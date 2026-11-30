"use client";

import { useEffect, useState } from "react";
import {
  ApiError,
  StealthBridgeClient,
  createBrowserBridgeClient,
  type Readiness
} from "@stealthbridge/sdk";

export function ClientSdkCheck() {
  const [result, setResult] = useState(
    () => `client-import-ok:${ApiError.name}:${StealthBridgeClient.name}`
  );

  useEffect(() => {
    const controller = new AbortController();
    const client = createBrowserBridgeClient();
    client
      .readiness({ signal: controller.signal })
      .then((ready: Readiness) => {
        setResult((prev) => `${prev}:ready-ok:${ready.payments}`);
      })
      .catch(() => {
        // Expected offline in Next.js fixture build
      });
    return () => {
      controller.abort();
    };
  }, []);

  return <p data-sdk-client>{result}</p>;
}
