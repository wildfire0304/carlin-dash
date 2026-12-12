/**
 * Auto-generated OpenAPI schema placeholder.
 * Run `pnpm gen:api` (or `make gen-api`) with the FastAPI backend running
 * to regenerate strictly typed paths directly from /openapi.json.
 */
export interface paths {
  "/api/v1/health": {
    get: {
      responses: {
        200: {
          content: {
            "application/json": {
              status: "ok" | "degraded";
              version: string;
              server_time_utc: string;
              mongo_connected: boolean;
            };
          };
        };
      };
    };
  };
}
