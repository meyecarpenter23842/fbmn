import {Client} from "pg";
import {createOpsWorker} from "./ops-worker-handler.mjs";
// Fixed production target; cannot be selected by an HTTP parameter or env.
export default createOpsWorker({target:"production",createClient:opts=>new Client(opts)});
