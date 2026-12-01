import {
  createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual
} from "node:crypto";

const FORMAT = "fbmn-neon-encrypted-snapshot";
export const SNAPSHOT_VERSION = 2;
const readableVersion = version => version === 1 || version === SNAPSHOT_VERSION;
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function quoteIdentifier(value) {
  if (typeof value !== "string" || !value || value.includes("\0"))
    throw new TypeError("Invalid SQL identifier");
  return '"' + value.replaceAll('"', '""') + '"';
}

// Read raw PG date/time, numeric and JSON text instead of lossy JS Date/Number
// conversions. Query-scoped parsers do not change the application's defaults.
export function snapshotPgTypes(fallback) {
  const rawOids = new Set([1082, 1114, 1184, 1700, 114, 3802]);
  return {
    getTypeParser(oid, format) {
      return format !== "binary" && rawOids.has(oid)
        ? value => value
        : fallback(oid, format);
    }
  };
}

export function encodePgCell(value, typeOid) {
  if (value !== null && Number(typeOid) === 1082) {
    // A default pg Date has lost its original calendar-day representation.
    // Only the query-scoped raw DATE text is safe for NET-price validity.
    if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value))
      throw new Error("Expected raw PostgreSQL DATE");
    return ["json", value];
  }
  if (value !== null && (Number(typeOid) === 114 || Number(typeOid) === 3802)) {
    if (typeof value !== "string") throw new Error("Expected raw PostgreSQL JSON");
    JSON.parse(value); // validate without reserializing numeric tokens
    return ["pg_json", value];
  }
  return encodeCell(value);
}

// Tagged values keep timestamps, binary data, int8 and raw PostgreSQL JSON unambiguous.
export function encodeCell(value) {
  if (value === null || value === undefined) return ["null"];
  if (Buffer.isBuffer(value)) return ["bytea", value.toString("base64")];
  if (value instanceof Date) {
    if (!Number.isFinite(value.valueOf())) throw new Error("Invalid timestamp");
    return ["timestamp", value.toISOString()];
  }
  if (typeof value === "bigint") return ["int8", value.toString()];
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Nonfinite numeric");
  return ["json", value];
}

export function decodeCell(cell) {
  if (!Array.isArray(cell)) throw new Error("Invalid tagged value");
  const [type, data] = cell;
  switch (type) {
    case "null": return null;
    case "bytea":
      if (typeof data !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data))
        throw new Error("Invalid bytea");
      return Buffer.from(data, "base64");
    case "timestamp":
      if (typeof data !== "string" || !Number.isFinite(Date.parse(data))) throw new Error("Invalid timestamp");
      return new Date(data);
    case "int8":
      if (typeof data !== "string" || !/^-?\d+$/.test(data)) throw new Error("Invalid int8");
      return BigInt(data);
    case "pg_json":
      if (typeof data !== "string") throw new Error("Invalid PostgreSQL JSON");
      JSON.parse(data);
      return data;
    case "json": return data;
    default: throw new Error("Unknown cell encoding");
  }
}

export function createSnapshot(metadata, tables) {
  if (!Array.isArray(tables) || tables.length === 0)
    throw new Error("Refusing empty snapshot");
  const keys = new Set();
  const exported = tables.map(table => {
    const { schema, name, columns, rows } = table;
    if (!schema || !name || !Array.isArray(columns) || !Array.isArray(rows))
      throw new Error("Invalid table export");
    const key = schema + "." + name;
    if (keys.has(key)) throw new Error("Duplicate table " + key);
    keys.add(key);
    if (rows.some(row => !Array.isArray(row) || row.length !== columns.length))
      throw new Error("Row shape mismatch for " + key);
    return { schema, name, columns, row_count: rows.length, row_sha256: digest(rows), rows };
  });
  return { format: FORMAT, version: SNAPSHOT_VERSION, metadata, tables: exported };
}

export function validateSnapshot(snapshot) {
  if (!snapshot || snapshot.format !== FORMAT || !readableVersion(snapshot.version) ||
      !Array.isArray(snapshot.tables) || snapshot.tables.length === 0)
    throw new Error("Invalid or incomplete snapshot");
  const seen = new Set();
  for (const table of snapshot.tables) {
    const key = table.schema + "." + table.name;
    if (seen.has(key)) throw new Error("Duplicate table");
    seen.add(key);
    if (!Array.isArray(table.columns) || !Array.isArray(table.rows) ||
        table.rows.length !== table.row_count ||
        table.rows.some(row => !Array.isArray(row) || row.length !== table.columns.length))
      throw new Error("Inconsistent table " + key);
    const actual = digest(table.rows);
    if (!/^[a-f0-9]{64}$/.test(table.row_sha256) ||
        !timingSafeEqual(Buffer.from(actual), Buffer.from(table.row_sha256)))
      throw new Error("Checksum mismatch for " + key);
  }
  return { table_count: snapshot.tables.length, row_count: snapshot.tables.reduce((n,t) => n+t.row_count,0) };
}

export function encryptSnapshot(snapshot, passphrase) {
  validateSnapshot(snapshot);
  if (typeof passphrase !== "string" || passphrase.length < 16)
    throw new Error("Snapshot passphrase must be at least 16 characters");
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const plaintext = Buffer.from(JSON.stringify(snapshot), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return JSON.stringify({
    format: FORMAT, version: snapshot.version, encryption: "aes-256-gcm", kdf: "scrypt",
    salt: salt.toString("base64"), nonce: nonce.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64")
  });
}

// Cloud Worker uses a cryptographically random 256-bit key from a separately
// managed vault, not a human passphrase. Existing scrypt archives stay readable.
function parseVaultKey(secret) {
  if (typeof secret!=="string" || !/^[0-9a-f]{64}$/i.test(secret))
    throw new Error("Invalid 256-bit backup vault key");
  return Buffer.from(secret,"hex");
}
export function encryptSnapshotWithKey(snapshot,secret) {
  validateSnapshot(snapshot);
  const key=parseVaultKey(secret);
  const nonce=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",key,nonce);
  const ciphertext=Buffer.concat([cipher.update(Buffer.from(JSON.stringify(snapshot),"utf8")),cipher.final()]);
  return JSON.stringify({format:FORMAT,version:snapshot.version,encryption:"aes-256-gcm",kdf:"raw-key-hex",
    nonce:nonce.toString("base64"),tag:cipher.getAuthTag().toString("base64"),ciphertext:ciphertext.toString("base64")});
}

export function decryptSnapshot(envelopeJson, passphrase) {
  const envelope = JSON.parse(envelopeJson);
  if (envelope?.format !== FORMAT || !readableVersion(envelope?.version) ||
      envelope.encryption !== "aes-256-gcm" || !["scrypt","raw-key-hex"].includes(envelope.kdf))
    throw new Error("Unsupported snapshot format");
  const salt = envelope.kdf==="scrypt" ? Buffer.from(envelope.salt, "base64") : null;
  const nonce = Buffer.from(envelope.nonce, "base64");
  const tag = Buffer.from(envelope.tag, "base64");
  if ((salt && salt.length !== 16) || nonce.length !== 12 || tag.length !== 16)
    throw new Error("Malformed encrypted snapshot");
  const key = envelope.kdf==="scrypt" ? scryptSync(passphrase, salt, 32) : parseVaultKey(passphrase);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(tag);
  const decoded = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, "base64")), decipher.final()
  ]);
  const snapshot = JSON.parse(decoded.toString("utf8"));
  validateSnapshot(snapshot);
  if (snapshot.version !== envelope.version)
    throw new Error("Snapshot version mismatch");
  return snapshot;
}
