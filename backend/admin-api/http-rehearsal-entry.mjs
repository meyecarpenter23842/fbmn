import {Client} from "pg";
import {createAdminStagingWorker} from "./staging-worker.mjs";
import {createRehearsalHttpWorker} from "../rehearsal/http-smoke.mjs";
export default createRehearsalHttpWorker({target:"admin",createClient:opts=>new Client(opts),
 createApplication:createDbClient=>createAdminStagingWorker({createDbClient,rehearsal:true})});
