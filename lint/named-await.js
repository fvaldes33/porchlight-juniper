/**
 * oxlint plugin: awaited values get a name before they are used.
 *
 *   const settings = await loadSettings(env);
 *   const assistantOn = isHouseAssistantOn(env, settings);
 *   if (!assistantOn) return off();
 *
 * An `await` may only stand on its own: a declaration's value, the right side
 * of an assignment, a statement, a `return`, or an arrow function's body.
 * Anywhere else (negated, a member read on it, a call argument, a condition,
 * an operand, inside an object or template) it hides the value it produced.
 * Same idea as SafetyRadar's biome plugins (no-negated-await, no-await-member),
 * one rule instead of two.
 */

/** Wrappers that don't change what the await is: `(await x) as T`, `(await x)!`. */
const TRANSPARENT = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "ParenthesizedExpression"]);

const MESSAGES = {
  UnaryExpression: "Don't negate an await inline. Put the awaited value in a named const, then test the const.",
  MemberExpression: "Don't read a member of an inline await. Put the awaited value in a named const, then read the member.",
  CallExpression: "Don't pass an await as an argument. Put the awaited value in a named const, then pass the const.",
  NewExpression: "Don't pass an await as an argument. Put the awaited value in a named const, then pass the const.",
};
const GENERIC = "Put the awaited value in a named const first, then use the const.";

/** The await stands alone in `parent` (as `child`). */
function standsAlone(parent, child) {
  switch (parent.type) {
    case "VariableDeclarator":
      return parent.init === child;
    case "AssignmentExpression":
      return parent.right === child;
    case "ExpressionStatement":
    case "ReturnStatement":
      return true;
    case "ArrowFunctionExpression":
      return parent.body === child;
    default:
      return false;
  }
}

const noInlineAwait = {
  meta: {
    type: "suggestion",
    docs: { description: "Require awaited values to be assigned to a named variable before they are used." },
    schema: [],
  },
  create(context) {
    return {
      AwaitExpression(node) {
        let child = node;
        let parent = node.parent;
        while (parent && TRANSPARENT.has(parent.type)) {
          child = parent;
          parent = parent.parent;
        }
        if (!parent || standsAlone(parent, child)) return;
        context.report({ node, message: MESSAGES[parent.type] ?? GENERIC });
      },
    };
  },
};

export default {
  meta: { name: "named-await" },
  rules: { "no-inline-await": noInlineAwait },
};
