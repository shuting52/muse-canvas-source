// Type-only fallback for the Muse platform package `@hatch/space-sdk`.
//
// The real package is a local tarball injected by the Muse space builder
// (`/opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz`) and is not
// available in standalone checkouts. The server still uses the real runtime
// when deployed inside a Muse space; this ambient declaration only gives
// TypeScript the action-definition and drizzle-like context types needed to
// infer `ApiRequest` / `ApiResponse` from `server/src/actions.ts` without the
// tarball.

declare module "@hatch/space-sdk" {
  import { z } from "zod";
  export { z };

  export interface DbQuery<T = any> extends PromiseLike<T[]> {
    where(...args: unknown[]): DbQuery<T>;
    orderBy(...args: unknown[]): DbQuery<T>;
    limit(...args: unknown[]): DbQuery<T>;
    offset(...args: unknown[]): DbQuery<T>;
    groupBy(...args: unknown[]): DbQuery<T>;
    returning(...args: unknown[]): Promise<T[]>;
  }

  export interface DbSelectQuery {
    from(table: unknown): DbQuery<any>;
  }

  export interface DbUpdateQuery extends PromiseLike<any> {
    where(...args: unknown[]): DbQuery<any>;
    returning?(...args: unknown[]): Promise<any[]>;
  }

  export interface DbMutationQuery {
    values(...args: unknown[]): DbQuery<any>;
    set(...args: unknown[]): DbUpdateQuery;
    where(...args: unknown[]): DbQuery<any>;
  }

  export interface DbLike {
    select(fields?: unknown): DbSelectQuery;
    insert(table: unknown): DbMutationQuery;
    update(table: unknown): DbMutationQuery;
    delete(table: unknown): DbMutationQuery;
  }

  export interface Ctx {
    db<T = unknown>(): DbLike;
    agent: {
      spawnTask(message: string, options?: Record<string, unknown>): Promise<any>;
    };
    inference: {
      complete<S extends z.ZodTypeAny = z.ZodTypeAny>(
        prompt: string,
        options?: {
          schema?: S;
          images?: unknown[];
          timeout_secs?: number;
        },
      ): Promise<z.infer<S>>;
    };
    blobs: {
      put(...args: any[]): Promise<any>;
      getUrl(...args: any[]): Promise<any>;
    };
    invalidateQueries?(...args: any[]): any;
  }

  export type ActionDefinition<
    Req extends z.ZodTypeAny = z.ZodTypeAny,
    Res extends z.ZodTypeAny = z.ZodTypeAny,
  > = {
    description: string;
    request: Req;
    response: Res;
    handler: (ctx: Ctx, args: z.infer<Req>) => unknown;
  };

  export function defineAction<
    Req extends z.ZodTypeAny,
    Res extends z.ZodTypeAny,
  >(definition: ActionDefinition<Req, Res>): ActionDefinition<Req, Res>;

  export type ActionsModule = Record<string, ActionDefinition<any, any>>;
}
