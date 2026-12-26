// Which client a rate limit counts an address as.
//
// One IPv6 connection has a whole /64 network of addresses (2^64) and may change them at will, so
// it is counted as the network. An IPv4 address is counted as it is, also inside an IPv6 one.

import { isIPv6 } from "node:net";

/** The limits' key for a client address; anything that isn't an IPv6 address comes back unchanged. */
export function addressKey(ip: string): string {
  const address = ip.split("%")[0]!; // a zone ("fe80::1%eth0")
  if (!isIPv6(address)) return ip;
  const [start, end] = address.split("::").map(numbers) as [number[], number[]?];
  // "::" stands for as many zeros as are missing.
  const groups = end ? [...start, ...Array<number>(Math.max(0, 8 - start.length - end.length)).fill(0), ...end] : start;
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return groups.slice(6).flatMap((g) => [g >> 8, g & 255]).join(".");
  }
  return `${groups.slice(0, 4).map((g) => g.toString(16)).join(":")}::/64`;
}

/** The 16-bit groups of part of an IPv6 address; an IPv4 tail ("::ffff:1.2.3.4") is two. */
const numbers = (part: string): number[] =>
  part === ""
    ? []
    : part.split(":").flatMap((g) => {
        if (!g.includes(".")) return [parseInt(g, 16)];
        const [a, b, c, d] = g.split(".").map(Number) as [number, number, number, number];
        return [a * 256 + b, c * 256 + d];
      });
