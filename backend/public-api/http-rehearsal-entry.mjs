import {Client} from "pg";
import {createStagingWorker} from "./staging-worker.mjs";
import {createRehearsalHttpWorker} from "../rehearsal/http-smoke.mjs";
export default createRehearsalHttpWorker({target:"public",createClient:opts=>new Client(opts),
 createApplication:createDbClient=>createStagingWorker({createDbClient,rehearsal:true})});
