// Generates the VAPID key pair for Web Push (the inactivity warning for web-only accounts).
// Prints env lines for .env. Keep the private key secret. See deploy/RUNBOOK.md and src/server/webpush.ts.

import { generateKeyPairSync } from "node:crypto";

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pub = publicKey.export({ format: "jwk" }) as { x: string; y: string };
const priv = privateKey.export({ format: "jwk" }) as { d: string };

// Web Push uses the raw uncompressed point (0x04 || x || y) and the raw 32-byte private scalar.
const point = Buffer.concat([Buffer.from([0x04]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]);
const scalar = Buffer.from(priv.d, "base64url");

console.log(`VAPID_PUBLIC_KEY=${point.toString("base64url")}`);
console.log(`VAPID_PRIVATE_KEY=${scalar.toString("base64url")}`);
