import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

function digest(flag) {
  return createHash("sha256").update(flag).digest();
}

function configuredFlags() {
  const raw = process.env.VULGENT_CTF_FLAGS;
  if (!raw) return [];
  const flags = JSON.parse(raw);
  if (!flags || typeof flags !== "object" || Array.isArray(flags)) throw new Error("Invalid flag configuration");
  const entries = Object.entries(flags);
  const seen = new Set();
  return entries.map(([id, flag]) => {
    if (!/^[a-z0-9-]{1,64}$/.test(id) || typeof flag !== "string" || !/^FLAG\{[^{}\s]{1,240}\}$/.test(flag) || seen.has(flag)) {
      throw new Error("Invalid flag configuration");
    }
    seen.add(flag);
    return { id, flag, hash: digest(flag) };
  });
}

export function flagForChallenge(id) {
  return configuredFlags().find((entry) => entry.id === id)?.flag;
}

export function checkFlag(flag) {
  const flags = configuredFlags();
  if (!flags.length) return { available: false };
  const submitted = digest(flag);
  const match = flags.find(({ hash }) => timingSafeEqual(hash, submitted));
  return { available: true, id: match?.id };
}
