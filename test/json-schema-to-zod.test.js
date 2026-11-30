import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { toZodShape } from "../src/llm/json-schema-to-zod.js";

const schemaOf = (inputSchema) => z.object(toZodShape(inputSchema));

test("returns an empty shape when there are no properties", () => {
  assert.deepEqual(toZodShape(undefined), {});
  assert.deepEqual(toZodShape({ type: "object" }), {});
});

test("required properties must be present, others are optional", () => {
  const schema = schemaOf({
    type: "object",
    properties: {
      title: { type: "string" },
      count: { type: "integer" },
    },
    required: ["title"],
  });

  assert.ok(schema.safeParse({ title: "Buy milk" }).success);
  assert.ok(schema.safeParse({ title: "Buy milk", count: 2 }).success);
  assert.equal(schema.safeParse({ count: 2 }).success, false);
  assert.equal(schema.safeParse({ title: 42 }).success, false);
  assert.equal(schema.safeParse({ title: "x", count: 1.5 }).success, false);
});

test("a default fills in a missing value", () => {
  const schema = schemaOf({
    type: "object",
    properties: { limit: { type: "number", default: 10 } },
    required: ["limit"],
  });

  assert.deepEqual(schema.parse({}), { limit: 10 });
});

test("nested objects are converted recursively", () => {
  const schema = schemaOf({
    type: "object",
    properties: {
      event: {
        type: "object",
        properties: {
          name: { type: "string" },
          allDay: { type: "boolean" },
        },
        required: ["name"],
      },
    },
    required: ["event"],
  });

  assert.ok(schema.safeParse({ event: { name: "Dentist" } }).success);
  assert.ok(schema.safeParse({ event: { name: "Dentist", allDay: true } }).success);
  assert.equal(schema.safeParse({ event: {} }).success, false);
  assert.equal(schema.safeParse({ event: { name: "Dentist", allDay: "yes" } }).success, false);
});

test("a string enum only accepts its values", () => {
  const schema = schemaOf({
    type: "object",
    properties: { priority: { type: "string", enum: ["low", "high"] } },
    required: ["priority"],
  });

  assert.ok(schema.safeParse({ priority: "low" }).success);
  assert.equal(schema.safeParse({ priority: "medium" }).success, false);
});

test("arrays convert their item type", () => {
  const schema = schemaOf({
    type: "object",
    properties: { tags: { type: "array", items: { type: "string" } } },
    required: ["tags"],
  });

  assert.ok(schema.safeParse({ tags: ["a", "b"] }).success);
  assert.equal(schema.safeParse({ tags: [1] }).success, false);
});

test("an unknown or missing type degrades to any", () => {
  const schema = schemaOf({
    type: "object",
    properties: {
      weird: { type: "frobnicate" },
      untyped: {},
    },
    required: ["weird", "untyped"],
  });

  assert.ok(schema.safeParse({ weird: 1, untyped: "x" }).success);
  assert.ok(schema.safeParse({ weird: { a: [1] }, untyped: null }).success);
});
