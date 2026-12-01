import { open, unlink } from "node:fs/promises";
export { PROJECT_ID, verifyProductionSource } from "./neon-source.mjs";

// Exclusive create: never delete a preexisting archive on EEXIST.
// If writing, flushing or closing fails, clean up only the newly created file.
export async function writeExclusiveArchive(path,encrypted,fs={open,unlink}) {
  const handle=await fs.open(path,"wx",0o600);
  try {
    await handle.writeFile(encrypted,"utf8");
    await handle.sync();
    await handle.close();
  } catch (error) {
    await handle.close().catch(()=>{});
    try { await fs.unlink(path); }
    catch { throw new Error("incomplete_archive_cleanup_failed"); }
    throw error;
  }
}
