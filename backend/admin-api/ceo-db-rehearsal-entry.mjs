import {Client} from "pg";
import {createCeoRehearsalWorker} from "./ceo-db-rehearsal-handler.mjs";
export default createCeoRehearsalWorker({createClient:opts=>new Client(opts)});
