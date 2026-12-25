// Ground truth that does not come from the language server being measured:
// a brute-force walk over every identifier with the TypeScript 5.9 checker.
// Tasks are chosen by rule and hash, never by hand.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Workspace } from '../src/workspace.ts';

const ts: any = createRequire(import.meta.url)('typescript-5');

/** Places are "file:line": the unit both ripgrep and lsp-nav print. */
export type Task = {
  scenario: 'impls' | 'refs' | 'signature' | 'unique';
  symbol: string;
  owner?: string;
  member: string;
  file: string;
  truth: string[];
  /** Neither required nor counted as noise: declarations, base and override members, typed object literals. */
  neutral: string[];
  /** signature tasks */
  returns?: string;
  annotated?: boolean;
  bodyEnd?: number;
};

const NOT_SOURCE = /(^|\/)(tests?|e2e|__tests__|samples?|examples?|integration|scripts|dev-docs)\/|\.(spec|test)\.|\.d\.ts$/;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

export async function buildTasks(root: string, perScenario: number): Promise<{ tasks: Task[]; loc: number; files: number }> {
  const workspace = new Workspace(root);
  await workspace.sync();
  const names = [...workspace.files.keys()].filter((file) => /\.[cm]?tsx?$/.test(file));
  const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile).config;
  const { options } = ts.parseJsonConfigFileContent({ ...config, include: [], files: [] }, ts.sys, root);
  const program = ts.createProgram(names.map((file) => path.join(root, file)), { ...options, noEmit: true });
  const checker = program.getTypeChecker();
  const sources = names.map((file) => [file, program.getSourceFile(path.join(root, file))] as const);

  const relative = (node: any): string => path.relative(root, node.getSourceFile().fileName);
  const placeOf = (node: any): string =>
    `${relative(node)}:${node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const keyOf = (node: any): string => `${node.getSourceFile().fileName}:${node.getStart()}`;
  const nameOf = (declaration: any): any => ts.getNameOfDeclaration(declaration) ?? declaration;
  const unalias = (symbol: any): any => (symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
  const isType = (node: any) => ts.isClassLike(node) || ts.isInterfaceDeclaration(node);

  // Everything an identifier refers to, as the positions of the declared names.
  const declarationsAt = (id: any): string[] => {
    const symbols = [unalias(checker.getSymbolAtLocation(id))];
    if (ts.isShorthandPropertyAssignment(id.parent)) symbols.push(unalias(checker.getShorthandAssignmentValueSymbol(id.parent)));
    if (ts.isBindingElement(id.parent) && ts.isObjectBindingPattern(id.parent.parent)) {
      const { propertyName, name } = id.parent;
      if (id === (propertyName ?? name)) symbols.push(checker.getTypeAtLocation(id.parent.parent).getProperty(id.text));
    }
    return symbols
      .filter(Boolean)
      .flatMap((symbol) => checker.getRootSymbols(symbol))
      .flatMap((symbol: any) => symbol.declarations ?? [])
      .map((declaration: any) => keyOf(nameOf(declaration)));
  };

  const references = new Map<string, Set<string>>(); // declaration key -> places
  const types: any[] = []; // class and interface declarations
  const functions: any[] = [];
  const membersNamed = new Map<string, number>();
  const wordCount = new Map<string, number>(); // top-level declarations per name
  const literals: any[] = [];
  const visit = (node: any): void => {
    if (ts.isIdentifier(node)) {
      const self = keyOf(node);
      for (const key of declarationsAt(node)) {
        if (key === self) continue;
        if (!references.has(key)) references.set(key, new Set());
        references.get(key)!.add(placeOf(node));
      }
    }
    if (isType(node)) {
      types.push(node);
      for (const name of new Set(node.members.map((member: any) => member.name?.text).filter(Boolean)) as Set<string>)
        membersNamed.set(name, (membersNamed.get(name) ?? 0) + 1);
    }
    if (ts.isFunctionDeclaration(node) && node.name) functions.push(node);
    if (ts.isObjectLiteralExpression(node)) literals.push(node);
    if ((isType(node) || ts.isFunctionDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isVariableDeclaration(node)) && node.name?.text)
      wordCount.set(node.name.text, (wordCount.get(node.name.text) ?? 0) + 1);
    ts.forEachChild(node, visit);
  };
  for (const [, source] of sources) visit(source);

  // Ancestor symbols of a class or interface, through extends and implements.
  const ancestorsMemo = new Map<any, Set<any>>();
  const ancestors = (symbol: any): Set<any> => {
    const known = ancestorsMemo.get(symbol);
    if (known) return known;
    const found = new Set<any>();
    ancestorsMemo.set(symbol, found);
    for (const declaration of (symbol.declarations ?? []).filter(isType))
      for (const clause of declaration.heritageClauses ?? [])
        for (const base of clause.types) {
          const parent = unalias(checker.getSymbolAtLocation(base.expression)) ?? checker.getTypeAtLocation(base)?.symbol;
          if (!parent) continue;
          found.add(parent);
          for (const further of ancestors(parent)) found.add(further);
        }
    return found;
  };
  const symbolOf = (declaration: any): any => checker.getSymbolAtLocation(nameOf(declaration)) ?? declaration.symbol;
  const classes = types.filter(ts.isClassLike).map((node) => ({ node, symbol: symbolOf(node) }));
  const allTypes = types.map((node) => symbolOf(node));
  const exportedFromSource = (node: any) =>
    node.name && !NOT_SOURCE.test(relative(node)) && !!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export);
  const declared = (symbol: any): string[] => (symbol.declarations ?? []).map((item: any) => placeOf(nameOf(item)));
  const refsOf = (symbol: any): string[] => {
    const own = new Set(declared(symbol));
    const places = (symbol.declarations ?? []).flatMap((item: any) => [...(references.get(keyOf(nameOf(item))) ?? [])]);
    return [...new Set<string>(places)].filter((place) => !own.has(place)).sort();
  };

  const candidates: Task[] = [];
  const seen = new Set<any>();
  for (const node of types.filter(exportedFromSource)) {
    const symbol = symbolOf(node);
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    const base = { symbol: node.name.text, member: node.name.text, file: relative(node) };

    const isAbstract = ts.isInterfaceDeclaration(node) || !!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Abstract);
    const implementing = classes.filter((item) => item.symbol && ancestors(item.symbol).has(symbol));
    if (isAbstract && implementing.length >= 3) {
      const typed = literals.filter((literal) => checker.getContextualType(literal)?.symbol === symbol);
      const subInterfaces = allTypes.filter((other) => ancestors(other).has(symbol)).flatMap(declared);
      candidates.push({
        ...base,
        scenario: 'impls',
        truth: [...new Set(implementing.map((item) => placeOf(nameOf(item.node))))].sort(),
        neutral: [...declared(symbol), ...typed.map(placeOf), ...subInterfaces],
      });
    }

    for (const member of node.members) {
      const isMethod = ts.isMethodDeclaration(member) || ts.isMethodSignature(member);
      if (!isMethod || !ts.isIdentifier(member.name)) continue;
      const method = checker.getSymbolAtLocation(member.name);
      if (!method || seen.has(method)) continue;
      seen.add(method);
      const name = member.name.text;
      const task = { symbol: `${base.symbol}.${name}`, owner: base.symbol, member: name, file: base.file };
      const truth = refsOf(method);
      if (membersNamed.get(name)! >= 5 && truth.length >= 3) {
        const relatives = [
          ...ancestors(symbol),
          ...allTypes.filter((other) => ancestors(other).has(symbol)),
        ].flatMap((other) => other.members?.get(name) ?? []);
        const neutral = relatives.flatMap((other: any) => [...declared(other), ...refsOf(other)]);
        candidates.push({ ...task, scenario: 'refs', truth, neutral: [...declared(method), ...neutral] });
      }
      if (ts.isMethodDeclaration(member) && member.body) functions.push(member);
    }

    if (wordCount.get(base.symbol) === 1 && base.symbol.length >= 8) {
      const truth = refsOf(symbol);
      if (truth.length >= 3) candidates.push({ ...base, scenario: 'unique', truth, neutral: declared(symbol) });
    }
  }
  for (const node of new Set(functions)) {
    const isMethod = ts.isMethodDeclaration(node);
    if (!node.body || !(isMethod ? exportedFromSource(node.parent) : exportedFromSource(node)) || !ts.isIdentifier(node.name)) continue;
    const signature = checker.getSignatureFromDeclaration(node);
    const owner = isMethod ? node.parent.name.text : undefined;
    const end = node.getSourceFile().getLineAndCharacterOfPosition(node.end).line + 1;
    candidates.push({
      scenario: 'signature',
      symbol: owner ? `${owner}.${node.name.text}` : node.name.text,
      owner,
      member: node.name.text,
      file: relative(node),
      truth: [placeOf(node.name)],
      neutral: declared(checker.getSymbolAtLocation(node.name)),
      returns: checker.typeToString(signature.getReturnType()),
      annotated: !!node.type,
      bodyEnd: end,
    });
  }

  const tasks = (['impls', 'refs', 'signature', 'unique'] as const).flatMap((scenario) =>
    candidates
      .filter((task) => task.scenario === scenario)
      .sort((a, b) => (hash(a.file + a.symbol) < hash(b.file + b.symbol) ? -1 : 1))
      .slice(0, perScenario),
  );
  const loc = names.reduce((sum, file) => sum + workspace.files.get(file)!.text.split('\n').length, 0);
  return { tasks, loc, files: names.length };
}
