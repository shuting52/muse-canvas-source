// Standalone replacement for the `@hatch/space-sdk/fields` build-time macro.
//
// The original `actionFields<typeof Actions>()` was expanded by the Muse SDK
// bundler using the server action zod schemas. In the standalone build we keep
// the same call shape (`FIELDS.saveCanvas.nodes.content`, ...) but return a
// deep proxy whose leaves are plain, empty DOM prop bags. Inputs keep their
// controlled `value` / `onChange` props; spreading an empty bag is a no-op.

import type { z } from "zod";

export type FieldProps = {
  maxLength?: number;
  minLength?: number;
  required?: boolean;
};

type NonNullish<T> = T extends null | undefined ? never : T;

type FieldsTree<T> = [NonNullish<T>] extends [readonly (infer U)[]]
  ? FieldsTree<NonNullish<U>>
  : [NonNullish<T>] extends [object]
    ? { [K in keyof NonNullish<T>]-?: FieldsTree<NonNullish<NonNullish<T>[K]>> }
    : FieldProps;

type RequestOf<A> = A extends { request: infer R extends z.ZodTypeAny }
  ? z.input<R>
  : unknown;

export type ActionFields<A> = {
  [K in keyof A]: FieldsTree<RequestOf<A[K]>>;
};

export function actionFields<A>(): ActionFields<A> {
  const cache = new Map<string, unknown>();
  const make = (path: string): unknown => {
    const cached = cache.get(path);
    if (cached) return cached;
    const proxy = new Proxy(
      {},
      {
        get(_target, prop) {
          if (
            typeof prop !== "string" ||
            prop === "then" ||
            prop === "toJSON" ||
            prop === "constructor"
          ) {
            return undefined;
          }
          return make(path ? `${path}.${prop}` : prop);
        },
        has() {
          return false;
        },
        ownKeys() {
          return [];
        },
        getOwnPropertyDescriptor() {
          return undefined;
        },
      },
    );
    cache.set(path, proxy);
    return proxy;
  };
  return make("") as ActionFields<A>;
}
