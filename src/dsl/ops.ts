import type { BinaryOp, Node, NodeId, UnaryOp } from "../node.js";

/**
 * An op argument after lowering: either a number literal or a Node (an
 * expression argument that's already been lowered). `lower.ts` produces these
 * before dispatching, so the ops table never needs to lower expressions itself.
 */
export type LoweredArg =
  { type: "num"; value: number } | { type: "node"; node: Node };

/**
 * Lower a call of an op to a Node with `id`: `recv` is already lowered, `args`
 * already reduced.
 */
type OpLower = (recv: Node, args: LoweredArg[], id: NodeId) => Node;

/**
 * How a plain (not all-caps, not `?`) word is read in some position: as a
 * literal, a lookup, or whatever the position the op itself is in reads as.
 */
export type Default = "literal" | "lookup" | "inherit";

export type OpDef = {
  /** Canonical DSL name — what `word.NAME` uses. */
  name: string;
  /** Alternate spellings that behave identically (e.g. `around` → insert). */
  aliases?: string[];
  /** One-line description; completion detail text. Lifted from Wordset docs. */
  doc: string;
  /** Param hint for completion, e.g. "word", "…index", "" for nullary. */
  params: string;
  /** How to lower it. Omitted for the lookup-forcers, which act on the word
   *  *before* it's lowered and so are handled specially in lower.ts. */
  lower?: OpLower;
  /** lookup / synonym / syn: force the receiver word to be a lookup. */
  forcesLookup?: boolean;
  /** How a plain word is read as this op's receiver. */
  receiver: Default;
  /** How a plain word is read as a word argument. */
  args?: Default;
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

function oneNumber(op: string, args: LoweredArg[]): number {
  expectArgs(op, args, 1);
  return numbers(op, args)[0]!;
}

function offset(n: number): 0 | 1 {
  if (n !== 0 && n !== 1) {
    throw new Error(`alternate expects an offset of 0 or 1, got ${n}`);
  }
  return n;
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

const unary = (op: UnaryOp): OpLower =>
  nullary(op, (r, id) => ({ id, op, children: [r] }));

const selectIndices = (op: string, indices: number[]): OpLower =>
  nullary(op, (r, id) => ({ id, op: "select", indices, children: [r] }));

const nodeArg =
  (op: string, fn: (r: Node, x: Node, id: NodeId) => Node): OpLower =>
  (r, a, id) =>
    fn(r, oneNode(op, a), id);

const binary = (op: BinaryOp): OpLower =>
  nodeArg(op, (r, x, id) => ({ id, op, children: [r, x] }));

const indicesArg =
  (op: "select" | "remove"): OpLower =>
  (r, a, id) => ({
    id,
    op,
    indices: numbers(op, a),
    children: [r],
  });

const twoNodeArg =
  (op: "replace" | "replaceAll"): OpLower =>
  (r, a, id) => ({ id, op, children: [r, ...twoNodes(op, a)] });

/** The single source of truth for DSL ops: name, docs, and how to lower. */
export const OPS: OpDef[] = [
  // nullary cryptic transformations
  {
    name: "anagram",
    params: "",
    doc: "Anagrams: THIS*",
    lower: unary("anagram"),
    receiver: "literal",
  },
  {
    name: "reverse",
    params: "",
    doc: "Reverse: SIHT<",
    lower: unary("reverse"),
    receiver: "lookup",
  },
  {
    name: "substring",
    params: "",
    doc: "Hidden word: _HI_",
    lower: unary("substring"),
    receiver: "literal",
  },
  {
    name: "homophone",
    params: "",
    doc: 'Homophone: "THIS"',
    lower: unary("homophone"),
    receiver: "lookup",
  },
  {
    name: "prefix",
    params: "",
    doc: "Proper prefix of each word: TH_",
    lower: unary("prefix"),
    receiver: "literal",
  },
  {
    name: "suffix",
    params: "",
    doc: "Proper suffix of each word: _IS",
    lower: unary("suffix"),
    receiver: "literal",
  },
  {
    name: "behead",
    params: "",
    doc: "Delete a leading substring: (-t)HIS",
    lower: unary("behead"),
    receiver: "inherit",
  },
  {
    name: "curtail",
    params: "",
    doc: "Delete a trailing substring: THI(-s)",
    lower: unary("curtail"),
    receiver: "inherit",
  },
  {
    name: "ends",
    params: "",
    doc: "Delete a middle substring: T(-hi)S",
    lower: unary("ends"),
    receiver: "literal",
  },
  {
    name: "centers",
    params: "",
    doc: "Center letters of each word: _HI_",
    lower: unary("centers"),
    receiver: "literal",
  },
  {
    name: "wordlike",
    params: "",
    doc: "Keep only word-like results",
    lower: unary("wordlike"),
    receiver: "inherit",
  },
  {
    name: "head",
    params: "",
    doc: "First letter of each word: T_",
    lower: selectIndices("head", [0]),
    receiver: "literal",
  },
  {
    name: "tail",
    params: "",
    doc: "Last letter of each word: _S",
    lower: selectIndices("tail", [-1]),
    receiver: "literal",
  },

  // one-wordset ops
  {
    name: "concat",
    params: "word",
    doc: "Concat: THIS+OTHER",
    lower: binary("concat"),
    receiver: "inherit",
    args: "inherit",
  },
  {
    name: "insert",
    aliases: ["around"],
    params: "word",
    doc: "Containment: TH(OTHER)IS",
    lower: binary("insert"),
    receiver: "lookup",
    args: "lookup",
  },
  {
    name: "inside",
    params: "word",
    doc: "Insert this into other: O(THIS)THER",
    lower: nodeArg("inside", (r, x, id) => ({
      id,
      op: "insert",
      children: [x, r],
    })),
    receiver: "lookup",
    args: "lookup",
  },
  {
    name: "delete",
    params: "word",
    doc: "Delete a subsequence: TH(-other)IS",
    lower: binary("delete"),
    receiver: "inherit",
    args: "lookup",
  },
  {
    name: "deleteAll",
    params: "word",
    doc: "Delete every appearance of a subsequence",
    lower: binary("deleteAll"),
    receiver: "inherit",
    args: "lookup",
  },
  {
    name: "union",
    params: "word",
    doc: "Union of two wordsets",
    lower: nodeArg("union", (r, x, id) => ({
      id,
      op: "union",
      children: [r, x],
    })),
    receiver: "inherit",
    args: "inherit",
  },

  // number ops
  {
    name: "index",
    params: "index",
    doc: "Keep the letter at one index",
    lower: (r, a, id) => ({
      id,
      op: "select",
      indices: [oneNumber("index", a)],
      children: [r],
    }),
    receiver: "literal",
  },
  {
    name: "select",
    params: "…index",
    doc: "Keep letters at indices: _I_",
    lower: indicesArg("select"),
    receiver: "literal",
  },
  {
    name: "remove",
    params: "…index",
    doc: "Remove letters at indices: TH_S",
    lower: indicesArg("remove"),
    receiver: "lookup",
  },
  {
    name: "alternate",
    params: "offset",
    doc: "Alternating letters: ThIs or tHiS",
    lower: (r, a, id) => ({
      id,
      op: "alternate",
      offset: offset(oneNumber("alternate", a)),
      children: [r],
    }),
    receiver: "literal",
  },

  // replacement ops
  {
    name: "replace",
    params: "word, word",
    doc: "Replace a subsequence: T(from→TO)S",
    lower: twoNodeArg("replace"),
    receiver: "lookup",
    args: "lookup",
  },
  {
    name: "replaceAll",
    params: "word, word",
    doc: "Replace every appearance of a subsequence",
    lower: twoNodeArg("replaceAll"),
    receiver: "lookup",
    args: "lookup",
  },
  {
    name: "replaceAt",
    params: "…index, word",
    doc: "Replace letters at indices with a word",
    lower: (r, a, id) => replaceAt("replaceAt", r, a, id),
    receiver: "lookup",
    args: "lookup",
  },

  // lookup-forcers (handled specially in lower.ts, before lowering the word)
  {
    name: "synonym",
    aliases: ["syn", "lookup"],
    params: "",
    doc: "Force a lookup (synonym/abbreviation)",
    forcesLookup: true,
    receiver: "lookup",
  },
];

/** Every op name and alias mapped to its definition. */
export const OP_BY_NAME = new Map<string, OpDef>(
  OPS.flatMap((op) =>
    [op.name, ...(op.aliases ?? [])].map((n) => [n, op] as const),
  ),
);
