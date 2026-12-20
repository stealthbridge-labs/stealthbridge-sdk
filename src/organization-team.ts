import {canonicalStellarAccountAddress} from "./wallet.js";

/** A member's role in an organisation. */
export type OrganizationTeamRole="owner"|"admin"|"operator"|"approver"|"viewer";
/** A member of an organisation. */
export type OrganizationTeamMember={
 account_address:string;role:OrganizationTeamRole;joined_at_unix:number
};
/** A Stellar account linked to the organisation. */
export type OrganizationTeamAccount={
 id:string;display_name:string;status:"pending"|"active";your_role:"owner"|"admin"
};
/** An organisation's team as the API reported it. */
export type OrganizationTeamSnapshot={
 schema_version:1;network:"testnet";source:"neon-organization-team";
 account_address:string;organization:OrganizationTeamAccount;
 members:OrganizationTeamMember[];next_cursor:string|null;
 business_verified:false;invitation_issuance_enabled:boolean;
 payment_execution_enabled:false;organization_payment_authorized:false
};

const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const roles=new Set(["owner","admin","operator","approver","viewer"]);
const exact=(value:Record<string,unknown>,fields:string[])=>
 Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
/** A valid roster remains non-financial metadata, NOT legal KYC, payment
 * approval, an invited user, or authority to access a Stellar contract.
 */
export function validOrganizationTeamSnapshot(
 payload:unknown,expectedOrganization:string,expectedAccount:string
):payload is OrganizationTeamSnapshot{
 const account=canonicalStellarAccountAddress(expectedAccount);
 if(!account||!UUID.test(expectedOrganization)||!payload||
  typeof payload!=="object"||Array.isArray(payload))return false;
 const value=payload as Record<string,unknown>;
 if(!exact(value,["schema_version","network","source","account_address","organization",
  "members","next_cursor","business_verified","invitation_issuance_enabled",
  "payment_execution_enabled","organization_payment_authorized"])||
   value.schema_version!==1||value.network!=="testnet"||
   value.source!=="neon-organization-team"||value.account_address!==account||
   value.business_verified!==false||typeof value.invitation_issuance_enabled!=="boolean"||
   value.payment_execution_enabled!==false||value.organization_payment_authorized!==false||
   !Array.isArray(value.members)||value.members.length>25||
   !value.organization||typeof value.organization!=="object"||
   Array.isArray(value.organization))return false;
 const org=value.organization as Record<string,unknown>;
 if(!exact(org,["id","display_name","status","your_role"])||
   org.id!==expectedOrganization||typeof org.display_name!=="string"||
   !org.display_name.trim()||org.display_name.trim()!==org.display_name||
   org.display_name.length>120||
   !["pending","active"].includes(String(org.status))||
   !["owner","admin"].includes(String(org.your_role))||
   org.status==="pending"&&org.your_role!=="owner")return false;
 if(org.status==="pending"&&value.invitation_issuance_enabled!==false)return false;
 const seen=new Set<string>();let last="";
 for(const candidate of value.members){
  if(!candidate||typeof candidate!=="object"||Array.isArray(candidate))return false;
  const member=candidate as Record<string,unknown>;
  const address=typeof member.account_address==="string"?
   canonicalStellarAccountAddress(member.account_address):null;
  if(!exact(member,["account_address","role","joined_at_unix"])||
   !address||address!==member.account_address||seen.has(address)||address<=last||
   !roles.has(String(member.role))||!Number.isSafeInteger(member.joined_at_unix)||
   Number(member.joined_at_unix)<=0)return false;
  seen.add(address);last=address;
 }
 if(value.next_cursor!==null&&
   (typeof value.next_cursor!=="string"||
    canonicalStellarAccountAddress(value.next_cursor)!==value.next_cursor||
    value.next_cursor!==last||value.members.length!==25))return false;
 if(org.status==="pending"&&
    (value.members.length!==1||value.next_cursor!==null||
     (value.members[0] as Record<string,unknown>).account_address!==account||
     (value.members[0] as Record<string,unknown>).role!=="owner"))return false;
 return true;
}

/** Fetches only with an already authenticated SAME-ORIGIN browser session.
 * No private key, identity assertion or financial transaction is sent.
 */
export async function readOrganizationTeam(
 expectedAccount:string,organization:string,
 options:{fetchImpl?:typeof fetch,signal?:AbortSignal,after?:string}={}
):Promise<OrganizationTeamSnapshot>{
 if(!canonicalStellarAccountAddress(expectedAccount)||!UUID.test(organization)||
  options.after!==undefined&&!canonicalStellarAccountAddress(options.after))
  throw new TypeError("Invalid organization, signer or pagination cursor.");
 const suffix=options.after?"?after="+encodeURIComponent(options.after):"";
 const response=await (options.fetchImpl??fetch)(
  "/api/account/organizations/"+organization+"/team"+suffix,{
   method:"GET",cache:"no-store",credentials:"same-origin",
   headers:{accept:"application/json"},
   ...(options.signal?{signal:options.signal}:{})
  });
 if(!response.ok)throw Error("Organization team information is unavailable.");
 const result:unknown=await response.json();
 if(!validOrganizationTeamSnapshot(result,organization,expectedAccount)||
    options.after&&result.members.some(member=>member.account_address<=options.after!))
  throw Error("Unverified or inconsistent organization team information.");
 return result;
}

/** A team change an owner or admin can make (backend f332d8f). */
export type TeamChange=
 |{action:"change_role";account_address:string;role:OrganizationTeamRole}
 |{action:"remove";account_address:string};
/** What changed, as the API recorded it. */
export type TeamChangeResult={
 organization_id:string;account_address:string;action:"role_changed"|"removed";
 from_role:OrganizationTeamRole;role:OrganizationTeamRole|null;event_id:string
};
/** The roles a member can be given. */
export const ASSIGNABLE_ROLES:readonly OrganizationTeamRole[]=["owner","admin","operator","approver","viewer"];
/** Mirrors the backend rule: owners change anyone else; admins only operators, approvers and viewers, never to admin or owner. */
export function mayChange(actor:OrganizationTeamRole,target:OrganizationTeamRole,next?:OrganizationTeamRole):boolean{
 const limited=(r:OrganizationTeamRole)=>r==="operator"||r==="approver"||r==="viewer";
 if(actor==="owner")return true;
 if(actor==="admin")return limited(target)&&(next===undefined||limited(next));
 return false;
}
/** Whether this change to a team is well formed. */
export function validTeamChange(value:unknown):value is TeamChange{
 if(!value||typeof value!=="object"||Array.isArray(value))return false;
 const v=value as Record<string,unknown>;
 const addr=typeof v.account_address==="string"&&canonicalStellarAccountAddress(v.account_address)===v.account_address;
 if(v.action==="change_role")return exact(v,["action","account_address","role"])&&addr&&roles.has(String(v.role));
 if(v.action==="remove")return exact(v,["action","account_address"])&&addr;
 return false;
}
/** Whether the API's answer is a complete result for this organisation. */
export function validTeamChangeResult(value:unknown,organizationId:string):value is TeamChangeResult{
 if(!value||typeof value!=="object"||Array.isArray(value))return false;
 const v=value as Record<string,unknown>;
 return v.organization_id===organizationId&&typeof v.account_address==="string"&&
  canonicalStellarAccountAddress(v.account_address)===v.account_address&&
  (v.action==="role_changed"&&roles.has(String(v.role))||v.action==="removed"&&v.role===null)&&
  roles.has(String(v.from_role))&&typeof v.event_id==="string"&&UUID.test(v.event_id);
}
/** Changes a member's role or removes them. The API decides whether you may. */
export async function changeTeam(organizationId:string,change:TeamChange,fetchImpl:typeof fetch=fetch):Promise<TeamChangeResult>{
 if(!UUID.test(organizationId)||!validTeamChange(change))throw new TypeError("Invalid team change.");
 const response=await fetchImpl("/api/account/organizations/"+organizationId+"/team",{
  method:"POST",cache:"no-store",credentials:"same-origin",
  headers:{"content-type":"application/json",accept:"application/json"},body:JSON.stringify(change)
 });
 if(!response.ok)throw Error(
  response.status===403?"Your role can't make this change.":
  response.status===404?"This business or member is no longer available to you.":
  response.status===409?"That member's role already changed, or they left. Refresh the team.":
  response.status===401?"Your session expired. Sign in again.":
  "The change couldn't be saved. Nothing was changed; try again.");
 const data:unknown=await response.json();
 if(!validTeamChangeResult(data,organizationId))throw Error("The change couldn't be verified. Refresh the team.");
 return data;
}
