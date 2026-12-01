// ADM-01. Every admin route requires a verified external identity and a DB grant.
import { handleCatalogue } from "./catalogue-service.mjs";
import { handleCms } from "./cms-service.mjs";
import { handleHomeLayout } from "./home-layout-service.mjs";
import {handleAppDownloadSettings} from "./app-download-service.mjs";
import {handleCategoryDisplay} from "./category-display-service.mjs";
import {handleSeoSettings} from "./seo-service.mjs";
import {handleChatHistory} from "./chat-history-service.mjs";
import {handleChatbotConfig} from "./chatbot-config-service.mjs";
import {handleContactRequests} from "./contact-requests-service.mjs";
import {handleOutsourcingRequests} from "./outsourcing-requests-service.mjs";
import { handleCatalogueBooks } from "./catalogue-books-service.mjs";
import { handlePricebook } from "./pricebook-service.mjs";
import { handleBulkPricebook } from "./pricebook-bulk-service.mjs";
import { handleManagedPriceLists } from "./managed-price-lists-service.mjs";
import {handleStaffUsers} from "./user-management-service.mjs";
import {allowed,PERMISSIONS} from "./user-permissions.mjs";
// No cookie/JWT claims may supply roles or channel scopes.
const ROUTES = new Map([
  ["/v1/admin/session", "session.read"],
  ["/v1/admin/channels", "channels.read"],
  ["/v1/admin/publish-capability", "publish.check"],
  ["/v1/admin/pricing-capability", "pricing.check"],
]);
const ROLES = new Set(["viewer", "editor", "publisher", "pricing", "admin", "ceo", "owner"]);
const PERMITTED = Object.freeze({
  "session.read": ROLES,
  "channels.read": ROLES,
  "publish.check": new Set(["publisher", "admin", "owner"]),
  "pricing.check": new Set(["pricing", "admin", "owner"]),
  "catalogue.manage": new Set(["owner", "admin", "editor"]),
  "cms.manage": new Set(["owner"]),
  "website.layout": new Set(["owner"]),
  "website.catalogue": new Set(["owner"]),
  "pricing.private": new Set(["owner","admin","pricing"]),
});
const error = (status, code, corsOrigin) =>
  reply(status, { error: { code, message: "Yêu cầu không thể xử lý." } }, corsOrigin);
function reply(status, body, corsOrigin) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
  });
  if (corsOrigin) headers.set("Access-Control-Allow-Origin", corsOrigin);
  return new Response(JSON.stringify(body), { status, headers });
}
export function createAdminApi({ verifyToken, loadActor, listChannels, recordAudit, catalogueDb, appDownloadRepository, seoRepository, homeLayoutRepository, categoryDisplayRepository, contactInboxRepository, outsourcingInboxRepository, pricebookRepository, catalogueR2, catalogueBookR2, googleSecret, credentialStore, cmsPublicSurfaceReady = false, allowedOrigins = [] }) {
  if (![verifyToken,loadActor,listChannels,recordAudit].every(f => typeof f === "function")) {
    throw new Error("ADM-01 dependencies required");
  }
  if (!Array.isArray(allowedOrigins) || !allowedOrigins.every(origin => {
    try { return new URL(origin).origin === origin && origin.startsWith("https://"); }
    catch { return false; }
  })) throw new Error("Invalid admin origin allowlist");
  const origins = new Set(allowedOrigins);
  return {
    async fetch(request) {
      const origin = request.headers.get("Origin");
      const corsOrigin = origin && origins.has(origin) ? origin : null;
      if (origin && !corsOrigin) return error(403, "origin_forbidden", null);
      const url = new URL(request.url);
      const isPdfUpload=url.pathname==="/v1/admin/website/catalogue/pdf-upload";
      const action = (url.pathname === "/v1/admin/users" || url.pathname === "/v1/admin/users/preflight") ? "users.manage" : (url.pathname === "/v1/admin/website/catalogue" || url.pathname.startsWith("/v1/admin/website/catalogue/")) ? "website.catalogue" :
        (url.pathname === "/v1/admin/website/home-layout" || url.pathname === "/v1/admin/website/app-download" || url.pathname === "/v1/admin/website/category-display" || url.pathname === "/v1/admin/website/seo" || url.pathname === "/v1/admin/website/outsourcing-requests" || url.pathname === "/v1/admin/website/contact-requests" || url.pathname === "/v1/admin/website/chatbot-config" || url.pathname === "/v1/admin/website/chat-history") ? "website.layout" : (url.pathname === "/v1/admin/cms" || url.pathname.startsWith("/v1/admin/cms/")) ? "cms.manage" :
        url.pathname.startsWith("/v1/admin/catalogue/") ? "catalogue.manage" :
        url.pathname.startsWith("/v1/admin/pricing/") ? "pricing.private" : ROUTES.get(url.pathname);
      if (!action) return error(404, "not_found", corsOrigin);
      if (request.method === "OPTIONS") {
        if (!corsOrigin) return error(403, "origin_forbidden", null);
        const resp = new Response(null, { status: 204, headers: {
          "Access-Control-Allow-Origin": corsOrigin,
          "Access-Control-Allow-Methods": isPdfUpload?"POST, OPTIONS":"GET, OPTIONS",
          "Access-Control-Allow-Headers": isPdfUpload
            ?"Authorization, Content-Type, X-Catalogue-Book-Id, X-Catalogue-Revision"
            :"Authorization, Content-Type",
          "Cache-Control": "no-store", "Vary": "Origin",
        } });
        return resp;
      }
      const authorization = request.headers.get("Authorization") || "";
      const match = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(authorization);
      if (!match) return error(401, "unauthenticated", corsOrigin);
      let subject;
      try { subject = await verifyToken(match[1]); }
      catch { return error(401, "unauthenticated", corsOrigin); }
      if (typeof subject !== "string" || subject.length < 1 || subject.length > 200) {
        return error(401, "unauthenticated", corsOrigin);
      }
      let actor;
      try { actor = await loadActor(subject); }
      catch { return error(503, "service_unavailable", corsOrigin); }
      if (!actor || !ROLES.has(actor.role) || actor.enabled !== true) {
        try { await recordAudit({ subject, action, outcome: "denied" }); }
        catch { return error(503, "service_unavailable", corsOrigin); }
        return error(403, "forbidden", corsOrigin);
      }
      const permission = action==="users.manage" ? "admin.users.manage" :
        action==="catalogue.manage" ? (request.method==="GET"?"admin.catalogue.read":"admin.catalogue.write") :
        action==="pricing.private" ? (request.method==="GET"?"admin.pricing.read":"admin.pricing.write") :
        action==="cms.manage" ? (request.method==="GET"?"admin.cms.read":"admin.cms.write") :
        (action==="website.layout"||action==="website.catalogue") ? (request.method==="GET"?"admin.website.read":"admin.website.write") : null;
      const delegatedCeoScope = request.method==="GET" && action==="website.layout" ? ({
        "/v1/admin/website/chat-history":"ceo.conversations",
        "/v1/admin/website/contact-requests":"ceo.contacts",
        "/v1/admin/website/outsourcing-requests":"ceo.outsourcing",
      })[url.pathname] : null;
      if ((permission && !allowed(actor,permission) && !(delegatedCeoScope && allowed(actor,delegatedCeoScope))) || (!permission && !PERMITTED[action].has(actor.role))) {
        try { await recordAudit({ subject, action, outcome: "denied" }); }
        catch { return error(503, "service_unavailable", corsOrigin); }
        return error(403, "forbidden", corsOrigin);
      }
      if (action === "users.manage")return handleStaffUsers({request,actor:{...actor,subject},db:catalogueDb});
      if (action === "website.catalogue") {
        const response=await handleCatalogueBooks({request,actor:{...actor,subject},
          db:catalogueDb,r2:catalogueBookR2});
        // Owner PDF streams come directly from the authenticated Worker (up to 20 MiB);
        // unlike small WebP uploads they cannot pass through Vercel's request-size cap.
        // Only the exact PDF intake route exposes a credentialed CORS response.
        if(isPdfUpload&&corsOrigin){
          const headers=new Headers(response.headers);
          headers.set("Access-Control-Allow-Origin",corsOrigin);
          headers.set("Vary","Origin");
          return new Response(response.body,{status:response.status,headers});
        }
        return response;
      }
      if (action === "website.layout") {
        const params={request,actor:{...actor,subject},db:catalogueDb};
        if(url.pathname==="/v1/admin/website/home-layout"&&homeLayoutRepository!==undefined)
          params.repository=homeLayoutRepository;
        if(url.pathname==="/v1/admin/website/category-display"&&categoryDisplayRepository!==undefined)
          params.repository=categoryDisplayRepository;
        if(url.pathname==="/v1/admin/website/contact-requests"&&contactInboxRepository!==undefined)
          params.repository=contactInboxRepository;
        if(url.pathname==="/v1/admin/website/outsourcing-requests"&&outsourcingInboxRepository!==undefined)
          params.repository=outsourcingInboxRepository;
        if(url.pathname === "/v1/admin/website/chat-history")return handleChatHistory(params);
        if(url.pathname === "/v1/admin/website/seo")return handleSeoSettings({...params,repository:seoRepository});
        if(url.pathname === "/v1/admin/website/app-download"){
          if(appDownloadRepository!==undefined)params.repository=appDownloadRepository;
          return handleAppDownloadSettings(params);
        }
        if(url.pathname === "/v1/admin/website/chatbot-config")return handleChatbotConfig({...params,googleSecret,credentialStore});
        return url.pathname === "/v1/admin/website/category-display"
          ? handleCategoryDisplay(params) : url.pathname === "/v1/admin/website/outsourcing-requests"
            ? handleOutsourcingRequests(params) : url.pathname === "/v1/admin/website/contact-requests" ? handleContactRequests(params) : handleHomeLayout(params);
      }
      if (action === "cms.manage") {
        return handleCms({request,actor:{...actor,subject},db:catalogueDb,r2:catalogueR2,publicSurfaceReady:cmsPublicSurfaceReady});
      }
      if (action === "pricing.private") {
        if (url.pathname === "/v1/admin/pricing/managed" || url.pathname.startsWith("/v1/admin/pricing/managed/")) {
          return handleManagedPriceLists({request,actor:{...actor,subject},db:catalogueDb});
        }
        if (url.pathname !== "/v1/admin/pricing/entries") {
          return handleBulkPricebook({request,actor:{...actor,subject},db:catalogueDb});
        }
        return handlePricebook({request,actor:{...actor,subject},db:catalogueDb,repository:pricebookRepository});
      }
      if (action === "catalogue.manage") {
        const result = await handleCatalogue({ request, actor:{...actor,subject}, db:catalogueDb, r2:catalogueR2 });
        // Worker and database both retain their own audit trail; never echo SQL errors.
        return result;
      }
      if (request.method !== "GET") return error(405, "method_not_allowed", corsOrigin);
      if (url.search !== "") return error(400, "invalid_query", corsOrigin);
      try {
        let data;
        if (action === "session.read") {
          const permissions=actor.role==="owner" ? PERMISSIONS.map(p=>p.key) : (actor.permissions||[]);
          data = { role: actor.role, channels: ["admin","owner"].includes(actor.role) ? ["public_web","dealer_app","consumer_app"] : actor.channels,
            permissions, adminAccess:actor.role==="owner"||permissions.some(p=>p.startsWith("admin.")) };
        } else if (action === "channels.read") {
          data = await listChannels(subject, ["admin","owner"].includes(actor.role));
        } else {
          data = { allowed: true };
        }
        await recordAudit({ subject, action, outcome: "allowed" });
        return reply(200, { data }, corsOrigin);
      } catch { return error(503, "service_unavailable", corsOrigin); }
    },
  };
}
