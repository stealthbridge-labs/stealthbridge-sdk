import {canonicalStellarAccountAddress} from "./wallet.js";

/** An invitation, sent or received. */
export type TeamInviteRecord={
 id:string;organization_id:string;organization_name:string;
 peer_address:string;role:"viewer";status:"pending"|"accepted"|"revoked"|"expired";
 created_at_unix:number;expires_at_unix:number
};
/** A single-use viewer invitation link of an organisation the caller manages. */
export type TeamInviteLink={
 id:string;organization_id:string;organization_name:string;role:"viewer";
 status:"pending"|"accepted"|"expired"|"revoked";accepted_by:string|null;
 created_at_unix:number;expires_at_unix:number
};
/** The account's invitations. */
export type TeamInvitationDirectory={
 schema_version:1;network:"testnet";source:"neon-team-invitations";
 account_address:string;received:TeamInviteRecord[];sent:TeamInviteRecord[];
 received_more:boolean;sent_more:boolean;
 business_verified:false;payment_execution_enabled:false;
 organization_payment_authorized:false;
 /** Present once the backend serves invitation links (links_available false until its migration). */
 links?:TeamInviteLink[];links_available?:boolean
};
function validLink(value:unknown):value is TeamInviteLink{
 if(!value||typeof value!=="object"||Array.isArray(value))return false;
 const row=value as Record<string,unknown>;
 return fields(row,["id","organization_id","organization_name","role","status","accepted_by","created_at_unix","expires_at_unix"])&&
  typeof row.id==="string"&&UUID.test(row.id)&&
  typeof row.organization_id==="string"&&UUID.test(row.organization_id)&&
  typeof row.organization_name==="string"&&row.organization_name.length>0&&row.organization_name.length<=120&&
  row.role==="viewer"&&["pending","accepted","expired","revoked"].includes(String(row.status))&&
  (row.accepted_by===null||typeof row.accepted_by==="string"&&canonicalStellarAccountAddress(row.accepted_by)===row.accepted_by)&&
  Number.isSafeInteger(row.created_at_unix)&&Number(row.created_at_unix)>0&&
  Number.isSafeInteger(row.expires_at_unix)&&Number(row.expires_at_unix)>Number(row.created_at_unix);
}
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const fields=(value:Record<string,unknown>,names:string[])=>
 Object.keys(value).length===names.length&&names.every(x=>Object.hasOwn(value,x));
/** Whether the API's answer is a complete list of invitations for this account. */
export function validTeamInvitationDirectory(value:unknown,address:string):value is TeamInvitationDirectory{
 const verified=canonicalStellarAccountAddress(address);
 if(!verified||!value||typeof value!=="object"||Array.isArray(value))return false;
 const directory=value as Record<string,unknown>;
 const base=["schema_version","network","source","account_address",
  "received","sent","received_more","sent_more","business_verified",
  "payment_execution_enabled","organization_payment_authorized"];
 const withLinks=Object.hasOwn(directory,"links")||Object.hasOwn(directory,"links_available");
 if(withLinks&&(typeof directory.links_available!=="boolean"||!Array.isArray(directory.links)||
  directory.links.length>20||!directory.links.every(validLink)))return false;
 if(!fields(directory,withLinks?[...base,"links","links_available"]:base)||
  directory.schema_version!==1||directory.network!=="testnet"||
  directory.source!=="neon-team-invitations"||
  directory.account_address!==verified||
  directory.business_verified!==false||
  directory.payment_execution_enabled!==false||
  directory.organization_payment_authorized!==false||
  typeof directory.received_more!=="boolean"||
  typeof directory.sent_more!=="boolean"||
  !Array.isArray(directory.received)||!Array.isArray(directory.sent)||
  directory.received.length>20||directory.sent.length>20)return false;
 const ids=new Set<string>();
 for(const list of [directory.received,directory.sent] as unknown[][]){
  for(const value of list){
   if(!value||typeof value!=="object"||Array.isArray(value))return false;
   const row=value as Record<string,unknown>;
   if(!fields(row,["id","organization_id","organization_name","peer_address",
    "role","status","created_at_unix","expires_at_unix"])||
    typeof row.id!=="string"||!UUID.test(row.id)||
    ids.has(row.id)||
    typeof row.organization_id!=="string"||!UUID.test(row.organization_id)||
    typeof row.organization_name!=="string"||
    row.organization_name.trim()!==row.organization_name||
    !row.organization_name||row.organization_name.length>120||
    typeof row.peer_address!=="string"||
    canonicalStellarAccountAddress(row.peer_address)!==row.peer_address||
    row.role!=="viewer"||
    !["pending","accepted","revoked","expired"].includes(String(row.status))||
    !Number.isSafeInteger(row.created_at_unix)||Number(row.created_at_unix)<=0||
    !Number.isSafeInteger(row.expires_at_unix)||
    Number(row.expires_at_unix)<=Number(row.created_at_unix))return false;
   ids.add(row.id);
   if(list===directory.received&&row.status!=="pending")return false;
   if(list===directory.received&&row.peer_address===verified)return false;
  }
 }
 return true;
}
/** Narrow business invitation reads to an authenticated organization. The scope is
 * signed by the server proxy; an unscoped read is used for incoming invites. */
export async function loadTeamInvitations(address:string,signal?:AbortSignal,organizationId?:string,fetchImpl:typeof fetch=fetch):Promise<TeamInvitationDirectory>{
 if(!canonicalStellarAccountAddress(address)||
   (organizationId!==undefined&&(!UUID.test(organizationId)||organizationId==="00000000-0000-0000-0000-000000000000")))
  throw new TypeError("Invalid invitation account or organization.");
 const url="/api/account/team-invites"+(organizationId?"?organization_id="+organizationId:"");
 const response=await fetchImpl(url,{
  method:"GET",cache:"no-store",credentials:"same-origin",
  ...(signal?{signal}:{})
 });
 if(!response.ok)throw Error("Team invitations are not available.");
 const value:unknown=await response.json();
 if(!validTeamInvitationDirectory(value,address)||
  (organizationId!==undefined&&(
   value.received.length!==0||value.received_more||
   value.sent.some(row=>row.organization_id!==organizationId)||
   (value.links??[]).some(row=>row.organization_id!==organizationId))))
  throw Error("Team invitations could not be verified.");
 return value;
}
/** Something to do with an invitation. */
export type TeamInviteAction=
 |{action:"create";organization_id:string;invited_account:string;role:"viewer"}
 |{action:"accept";invitation_id:string}
 |{action:"revoke";invitation_id:string}
 |{action:"create_link";organization_id:string}
 |{action:"accept_link";token:string}
 |{action:"revoke_link";invitation_id:string};
/** The format of the secret part of an invite link. */
export const LINK_TOKEN=/^sbinv_[0-9a-f]{64}$/;
/** A new invite link. `token_once` is shown only this once: whoever has it can join as a viewer. */
export type CreatedLink={invitation_id:string;organization_id:string;role:"viewer";token_once:string;expires_at_unix:number};
/** The organisation joined through an invite link. */
export type JoinedByLink={organization_id:string;organization_name:string;role:"viewer"};
/** Whether the API's answer is a new invite link for this organisation. */
export function validCreatedLink(v:unknown,organizationId:string):v is CreatedLink{
 if(!v||typeof v!=="object"||Array.isArray(v))return false;
 const r=v as Record<string,unknown>;
 return typeof r.invitation_id==="string"&&UUID.test(r.invitation_id)&&r.organization_id===organizationId&&
  r.role==="viewer"&&typeof r.token_once==="string"&&LINK_TOKEN.test(r.token_once)&&
  Number.isSafeInteger(r.expires_at_unix)&&Number(r.expires_at_unix)>0;
}
/** Whether the API's answer confirms joining by link. */
export function validJoinedByLink(v:unknown):v is JoinedByLink{
 if(!v||typeof v!=="object"||Array.isArray(v))return false;
 const r=v as Record<string,unknown>;
 return typeof r.organization_id==="string"&&UUID.test(r.organization_id)&&typeof r.organization_name==="string"&&
  r.organization_name.length>0&&r.organization_name.length<=120&&r.role==="viewer";
}
/** Whether this invitation action is well formed. */
export function validTeamInviteAction(value:unknown):value is TeamInviteAction{
 if(!value||typeof value!=="object"||Array.isArray(value))return false;
 const action=value as Record<string,unknown>;
 if(action.action==="create")return fields(action,["action","organization_id","invited_account","role"])&&
  typeof action.organization_id==="string"&&UUID.test(action.organization_id)&&
  action.role==="viewer"&&typeof action.invited_account==="string"&&
  canonicalStellarAccountAddress(action.invited_account)===action.invited_account;
 if(action.action==="accept"||action.action==="revoke"||action.action==="revoke_link")return fields(action,["action","invitation_id"])&&
  typeof action.invitation_id==="string"&&UUID.test(action.invitation_id);
 if(action.action==="create_link")return fields(action,["action","organization_id"])&&
  typeof action.organization_id==="string"&&UUID.test(action.organization_id);
 if(action.action==="accept_link")return fields(action,["action","token"])&&
  typeof action.token==="string"&&LINK_TOKEN.test(action.token);
 return false;
}
/** Invites, accepts, declines or revokes as the signed-in account. */
export async function submitTeamInviteAction(action:TeamInviteAction,fetchImpl:typeof fetch=fetch):Promise<CreatedLink|JoinedByLink|null>{
 if(!validTeamInviteAction(action))throw new TypeError("Invalid viewer invitation request.");
 const response=await fetchImpl("/api/account/team-invites",{
  method:"POST",cache:"no-store",credentials:"same-origin",
  headers:{"content-type":"application/json"},body:JSON.stringify(action)
 });
 if(response.status===204)return null;
 if(response.ok){
  const data:unknown=await response.json();
  if(action.action==="create_link"&&validCreatedLink(data,action.organization_id))return data;
  if(action.action==="accept_link"&&validJoinedByLink(data))return data;
  throw Error("The invitation response couldn't be verified. Refresh to check.");
 }
 if(response.status===404&&action.action==="accept_link")throw Error("This invitation link isn't valid. It may have expired, been used or been revoked.");
 if(response.status===409)throw Error("The invitation already exists, expired, or its membership changed. Refresh to check.");
 if(response.status===401||response.status===403)throw Error("Your session or organization permissions no longer allow this action.");
 throw Error("This invitation action could not be completed.");
}
