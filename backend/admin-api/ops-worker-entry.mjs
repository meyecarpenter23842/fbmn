import {Client} from "pg";
import {createOpsWorker} from "./ops-worker-handler.mjs";
export default createOpsWorker({createClient:opts=>new Client(opts)});
