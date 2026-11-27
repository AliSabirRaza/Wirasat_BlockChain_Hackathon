const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function randomHex(nBytes) {
  const bytes = new Uint8Array(nBytes);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function sha256File(file) {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return "0x" + bytesToHex(new Uint8Array(digest));
}

export async function sha256Text(str) {
  const bytes = encoder.encode(str);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return "0x" + bytesToHex(new Uint8Array(digest));
}

export function canonicalizeDesc({ title = "", category = "", description = "", locationHint = "" }) {
  return JSON.stringify({
    title: String(title).trim(),
    category: String(category).trim(),
    description: String(description).trim(),
    locationHint: String(locationHint).trim(),
  });
}

export async function computeDescHash(salt, fields) {
  const canonical = canonicalizeDesc(fields);
  return sha256Text(`${salt}:${canonical}`);
}

async function deriveAesKey(passphrase, saltBytes, iterations = 600000) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptVault(vaultObj, passphrase) {
  if (!passphrase || passphrase.length < 1) {
    throw new Error("Passphrase is required");
  }
  const kdfSalt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 600000;

  const key = await deriveAesKey(passphrase, kdfSalt, iterations);
  const plaintext = encoder.encode(JSON.stringify(vaultObj));
  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plaintext
  );

  return {
    schema: "wirasat-vault-enc/1",
    chainId: vaultObj.chainId,
    contract: vaultObj.contract,
    kdf: {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations,
      salt: bytesToBase64(kdfSalt),
    },
    cipher: {
      name: "AES-GCM",
      iv: bytesToBase64(iv),
    },
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };
}

export async function decryptVault(encryptedFileObj, passphrase) {
  if (!encryptedFileObj || encryptedFileObj.schema !== "wirasat-vault-enc/1") {
    throw new Error("Invalid vault file format");
  }
  if (!passphrase) {
    throw new Error("Passphrase is required");
  }

  const kdfSalt = base64ToBytes(encryptedFileObj.kdf.salt);
  const iterations = encryptedFileObj.kdf.iterations || 600000;
  const iv = base64ToBytes(encryptedFileObj.cipher.iv);
  const ciphertext = base64ToBytes(encryptedFileObj.ciphertext);

  const key = await deriveAesKey(passphrase, kdfSalt, iterations);
  let decryptedBuffer;
  try {
    decryptedBuffer = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      ciphertext
    );
  } catch {
    throw new Error("Wrong passphrase");
  }

  const parsed = JSON.parse(decoder.decode(decryptedBuffer));
  if (!parsed || parsed.schema !== "wirasat-vault/1") {
    throw new Error("Decrypted vault has an unexpected schema");
  }
  return parsed;
}

export function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function readJsonFile(file) {
  const text = await file.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Selected file is not valid JSON");
  }
}

export async function runCryptoSelfTest() {
  const sampleVault = {
    schema: "wirasat-vault/1",
    chainId: 43113,
    contract: "0x0000000000000000000000000000000000000001",
    owner: "0x0000000000000000000000000000000000000002",
    createdAt: new Date().toISOString(),
    assets: [],
  };

  const encrypted = await encryptVault(sampleVault, "correct-horse-battery");
  const decrypted = await decryptVault(encrypted, "correct-horse-battery");
  if (decrypted.contract !== sampleVault.contract) {
    throw new Error("Round-trip decrypt mismatch");
  }

  let wrongRejected = false;
  try {
    await decryptVault(encrypted, "wrong-passphrase");
  } catch (err) {
    wrongRejected = err.message === "Wrong passphrase";
  }
  if (!wrongRejected) {
    throw new Error("Wrong passphrase was not rejected cleanly");
  }

  const salt = "0123456789abcdef0123456789abcdef";
  const fields = {
    title: "House — Model Town",
    category: "Property",
    description: "Original sale deed, 1 kanal",
    locationHint: "Steel almirah, top drawer",
  };
  const h1 = await computeDescHash(salt, fields);
  const h2 = await computeDescHash(salt, { ...fields, title: "  House — Model Town  " });
  if (h1 !== h2 || !h1.startsWith("0x") || h1.length !== 66) {
    throw new Error("descHash determinism check failed");
  }

  return { ok: true, descHashSample: h1 };
}
