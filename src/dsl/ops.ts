import type {
  IndexExpr,
  Node,
  NodeId,
  Selection,
  SliceSpec,
  UnaryOp,
} from "../node.js";

/** An op argument after lowering: either a number literal or a Node. */
export type LoweredArg =
  { type: "num"; value: number } | { type: "node"; node: Node };

/** Lower a call of an op to a Node with `id`. */
type OpLower = (recv: Node, args: LoweredArg[], id: NodeId) => Node;

export type OpDef = {
  /** `word.NAME` */
  name: string;
  /** One-line description, used in completion details. */
  doc: string;
  /**
   * Param description, used in completion details, e.g. "word", "…index", "".
   * TODO: allow this to be optional in the spec, rather than requiring ""
   */
  params: string;
  lower: OpLower;
  /**
   * If this op's receiver is usually a literal.
   * TODO: the boolean is a bit unseemly, we should probably use "literal" | "lookup"
   */
  literalReceiver?: boolean;
};

// Argument validators + combinators.
// Each takes the op name so the error message names the offending op.

function expectArgs(op: string, args: LoweredArg[], n: number): void {
  if (args.length !== n) {
    throw new Error(`${op} expects ${n} argument(s), got ${args.length}`);
  }
}

function nodes(op: string, args: LoweredArg[]): Node[] {
  return args.map((arg) => {
    if (arg.type !== "node") {
      throw new Error(`${op} expects word arguments, got a number`);
    }
    return arg.node;
  });
}

function oneNode(op: string, args: LoweredArg[]): Node {
  expectArgs(op, args, 1);
  return nodes(op, args)[0]!;
}

function twoNodes(op: string, args: LoweredArg[]): [Node, Node] {
  expectArgs(op, args, 2);
  const [a, b] = nodes(op, args);
  return [a!, b!];
}

function numbers(op: string, args: LoweredArg[]): number[] {
  if (args.length === 0) {
    throw new Error(`${op} expects at least one number`);
  }
  return args.map((arg) => {
    if (arg.type !== "num") {
      throw new Error(`${op} expects number arguments`);
    }
    return arg.value;
  });
}

function replaceAt(op: string, r: Node, args: LoweredArg[], id: NodeId): Node {
  if (args.length < 2) {
    throw new Error(`${op} expects indices and a replacement word`);
  }
  const to = args[args.length - 1]!;
  if (to.type !== "node") {
    throw new Error(`${op}'s last argument must be a word`);
  }
  const indices = args.slice(0, -1).map((arg) => {
    if (arg.type !== "num") {
      throw new Error(`${op}'s indices must be numbers`);
    }
    return arg.value;
  });
  return { id, op: "replaceAt", indices, children: [r, to.node] };
}

const nullary =
  (op: string, fn: (r: Node, id: NodeId) => Node): OpLower =>
  (r, a, id) => {
    expectArgs(op, a, 0);
    return fn(r, id);
  };

const unary = (name: string, op: UnaryOp): OpLower =>
  nullary(name, (r, id) => ({ id, op, children: [r] }));

const indicesOp = (
  name: string,
  op: "select" | "remove",
  indices: number[],
): OpLower => nullary(name, (r, id) => ({ id, op, indices, children: [r] }));

const alternate = (name: string, offset: 0 | 1): OpLower =>
  nullary(name, (r, id) => ({ id, op: "alternate", offset, children: [r] }));

const slice = (
  name: string,
  selections: Selection[],
  mode: SliceSpec["mode"],
): OpLower =>
  nullary(name, (r, id) => ({
    id,
    op: "slice",
    selections,
    mode,
    children: [r],
  }));

const twoNodeArg =
  (op: "replace" | "replaceAll"): OpLower =>
  (r, a, id) => ({ id, op, children: [r, ...twoNodes(op, a)] });

const range = (start: IndexExpr | null, stop: IndexExpr | null): Selection => ({
  kind: "range",
  start,
  stop,
  step: null,
});

const heartStart: IndexExpr = {
  op: "//",
  left: { op: "-", left: "n", right: 1 },
  right: 2,
};
const heart = range(heartStart, { op: "-", left: "n", right: heartStart });

const halfway: IndexExpr = { op: "/", left: "n", right: 2 };

/**
 * Source of truth for DSL ops. Operators (`in`, `+`, `-`, `|`, `=`), slices,
 * and `?` are handled in lower.ts.
 */
export const OPS: OpDef[] = [
  // cryptic transformations
  {
    name: "anagram",
    params: "",
    doc: "Anagram: THIS*",
    lower: unary("anagram", "anagram"),
    literalReceiver: true,
  },
  {
    name: "reverse",
    params: "",
    doc: "Reverse: SIHT<",
    lower: unary("reverse", "reverse"),
  },
  {
    name: "hidden",
    params: "",
    doc: "Hidden word: _HI_",
    lower: unary("hidden", "substring"),
    literalReceiver: true,
  },
  {
    name: "homophone",
    params: "",
    doc: "Homophone",
    lower: unary("homophone", "homophone"),
  },
  {
    name: "rotate",
    params: "shift?",
    doc: "Rotate letters: (-t)HIS(T)",
    lower: (r, a, id) => {
      if (a.length > 1) {
        throw new Error(`rotate expects 0 or 1 argument(s), got ${a.length}`);
      }
      const shift = a.length === 0 ? null : numbers("rotate", a)[0]!;
      return { id, op: "rotate", shift, children: [r] };
    },
  },
  // TODO: actually represent this in the dsl
  {
    name: "wordlike",
    params: "",
    doc: "Keep only word-like results",
    lower: unary("wordlike", "wordlike"),
  },

  // exact positional ops
  {
    name: "first",
    params: "",
    doc: "First letter of each word: T_",
    lower: indicesOp("first", "select", [0]),
    literalReceiver: true,
  },
  {
    name: "last",
    params: "",
    doc: "Last letter of each word: _S",
    lower: indicesOp("last", "select", [-1]),
    literalReceiver: true,
  },
  {
    name: "behead",
    params: "",
    doc: "Drop the first letter: (-t)HIS",
    lower: indicesOp("behead", "remove", [0]),
  },
  {
    name: "curtail",
    params: "",
    doc: "Drop the last letter: THI(-s)",
    lower: indicesOp("curtail", "remove", [-1]),
  },
  {
    name: "ends",
    params: "",
    doc: "First and last letters: T_S",
    lower: indicesOp("ends", "select", [0, -1]),
    literalReceiver: true,
  },
  {
    name: "inner",
    params: "",
    doc: "Drop first and last letters: (-t)HI(-s)",
    lower: indicesOp("inner", "remove", [0, -1]),
  },
  {
    name: "heart",
    params: "",
    doc: "Middle letter or two: _HI_",
    lower: slice("heart", [heart], "keep"),
    literalReceiver: true,
  },
  {
    name: "heartless",
    params: "",
    doc: "Drop the middle letter or two: T(-hi)S",
    lower: slice("heartless", [heart], "delete"),
  },
  {
    name: "evens",
    params: "",
    doc: "Letters 2, 4, …: tHiS",
    lower: alternate("evens", 1),
    literalReceiver: true,
  },
  {
    name: "odds",
    params: "",
    doc: "Letters 1, 3, …: ThIs",
    lower: alternate("odds", 0),
    literalReceiver: true,
  },
  {
    name: "firstHalf",
    params: "",
    doc: "First half: TH_",
    lower: slice("firstHalf", [range(null, halfway)], "keep"),
    literalReceiver: true,
  },
  {
    name: "secondHalf",
    params: "",
    doc: "Second half: _IS",
    lower: slice("secondHalf", [range(halfway, null)], "keep"),
    literalReceiver: true,
  },
  {
    name: "half",
    params: "",
    doc: "First or second half: TH_ or _IS",
    lower: slice("half", [range(null, halfway), range(halfway, null)], "keep"),
    literalReceiver: true,
  },

  // any-length positional ops
  {
    name: "prefix",
    params: "",
    doc: "Any proper prefix of each word: TH_",
    lower: unary("prefix", "prefix"),
    literalReceiver: true,
  },
  {
    name: "suffix",
    params: "",
    doc: "Any proper suffix of each word: _IS",
    lower: unary("suffix", "suffix"),
  },
  {
    name: "core",
    params: "",
    doc: "Drop the same number of letters from each end: _HI_",
    lower: unary("core", "centers"),
    literalReceiver: true,
  },
  {
    name: "gut",
    params: "",
    doc: "Delete any middle substring: T(-hi)S",
    lower: unary("gut", "ends"),
    literalReceiver: true,
  },

  // index ops
  {
    name: "drop",
    params: "…index",
    doc: "Drop letters at indices: TH(-i)S",
    lower: (r, a, id) => ({
      id,
      op: "remove",
      indices: numbers("drop", a),
      children: [r],
    }),
  },
  {
    name: "replaceAt",
    params: "…index, word",
    doc: "Replace letters at indices with a word",
    lower: (r, a, id) => replaceAt("replaceAt", r, a, id),
  },

  // word-argument ops
  {
    name: "replace",
    params: "word, word",
    doc: "Replace a subsequence: T(from→TO)S",
    lower: twoNodeArg("replace"),
  },
  {
    name: "replaceAll",
    params: "word, word",
    doc: "Replace every appearance of a subsequence",
    lower: twoNodeArg("replaceAll"),
  },
  {
    name: "deleteAll",
    params: "word",
    doc: "Delete every appearance of a subsequence",
    lower: (r, a, id) => ({
      id,
      op: "deleteAll",
      children: [r, oneNode("deleteAll", a)],
    }),
  },
];

export const OP_BY_NAME = new Map<string, OpDef>(
  OPS.map((op) => [op.name, op] as const),
);
