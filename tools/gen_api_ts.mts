/**
 * Arma la referencia de la API de TypeScript a partir del TSDoc del código.
 *
 * Recorre lo que exporta cada entrada pública del paquete y escribe una página por entrada en
 * `docs/api/ts/`. No depende de nada más que del compilador de TypeScript.
 *
 * Uso, desde la raíz: `node tools/gen_api_ts.mts`. Con `--check` no escribe nada: falla si una
 * clase, una interfaz, una función, un tipo o una constante exportada no tiene comentario.
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs', 'api', 'ts');
// Las mismas entradas que `exports` de ts/package.json.
const ENTRIES = ['index', 'standard', 'node', 'otel', 'testing'];
const FRONT_MATTER = '---\neditLink: false\nlastUpdated: false\n---\n\n';

const printer = ts.createPrinter({ removeComments: true });

type Group = 'functions' | 'classes' | 'interfaces' | 'types' | 'constants';
const GROUPS: Group[] = ['functions', 'classes', 'interfaces', 'types', 'constants'];

function specifier(entry: string): string {
  return entry === 'index' ? 'omniwebhook' : `omniwebhook/${entry}`;
}

function code(text: string): string {
  return `\`\`\`ts\n${text}\n\`\`\`\n`;
}

function prose(text: string): string {
  // `v-pre`: el texto de un comentario no es una plantilla, aunque tenga llaves.
  return text ? `::: v-pre\n${text}\n:::\n` : '';
}

/**
 * El comentario que abre el archivo. Cuenta como tal si lo que le sigue importa o reexporta:
 * si le sigue una declaración, el comentario es de esa declaración.
 */
function fileComment(source: ts.SourceFile): string {
  const text = source.getFullText();
  const [first] = ts.getLeadingCommentRanges(text, 0) ?? [];
  const next = source.statements[0];
  const isHeader =
    next !== undefined && (ts.isImportDeclaration(next) || ts.isExportDeclaration(next));
  if (!first || !text.startsWith('/**', first.pos) || !isHeader) {
    return '';
  }
  return text
    .slice(first.pos + 3, first.end - 2)
    .split('\n')
    .map((line) => line.replace(/^\s*\* ?/, ''))
    .join('\n')
    .trim();
}

const INHERIT_DOC = /^\{@inheritDoc\s+([\w$]+)\.([\w$]+)\s*\}$/;

/** Resuelve `{@inheritDoc Tipo.miembro}`: el comentario del miembro de ese tipo. */
function inherited(text: string, symbol: ts.Symbol, checker: ts.TypeChecker): string {
  const match = INHERIT_DOC.exec(text);
  const location = symbol.getDeclarations()?.[0];
  if (!match || !location) {
    return text;
  }
  const [, owner, member] = match;
  let source = checker
    .getSymbolsInScope(location, ts.SymbolFlags.Type | ts.SymbolFlags.Alias)
    .find((candidate) => candidate.getName() === owner);
  // Un tipo exportado del mismo archivo aparece en el alcance como su símbolo local.
  source = source && checker.getExportSymbolOfSymbol(source);
  if (source && source.flags & ts.SymbolFlags.Alias) {
    source = checker.getAliasedSymbol(source);
  }
  const target = source && member && checker.getDeclaredTypeOfSymbol(source).getProperty(member);
  if (!target) {
    throw new Error(`No se encontró ${owner}.${member}, citado por {@inheritDoc}`);
  }
  return documentation(target, checker);
}

function documentation(symbol: ts.Symbol, checker: ts.TypeChecker): string {
  const own = ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim();
  const text = inherited(own, symbol, checker);
  const examples = symbol
    .getJsDocTags(checker)
    .filter((tag) => tag.name === 'example')
    .map((tag) => `**Ejemplo**\n\n${ts.displayPartsToString(tag.text).trim()}`);
  return [text, ...examples].filter(Boolean).join('\n\n');
}

/** Imprime un nodo, también uno armado por el compilador, en el contexto de su archivo. */
function print(node: ts.Node, context: ts.Node = node): string {
  return printer.printNode(ts.EmitHint.Unspecified, node, context.getSourceFile());
}

// `async` no cambia cómo se llama: el tipo que devuelve ya dice que es una promesa.
const DROPPED = new Set([
  ts.SyntaxKind.ExportKeyword,
  ts.SyntaxKind.DefaultKeyword,
  ts.SyntaxKind.AsyncKeyword,
]);

function withoutExport<T extends ts.ModifierLike>(modifiers: ts.NodeArray<T> | undefined): T[] {
  return (modifiers ?? []).filter((m) => !DROPPED.has(m.kind));
}

/** Los parámetros de un constructor sin `private`, `readonly` ni otros modificadores. */
function plainParameters(
  parameters: ts.NodeArray<ts.ParameterDeclaration>,
): ts.ParameterDeclaration[] {
  return parameters.map((p) =>
    ts.factory.updateParameterDeclaration(
      p,
      undefined,
      p.dotDotDotToken,
      p.name,
      p.questionToken,
      p.type,
      p.initializer,
    ),
  );
}

/** El tipo que devuelve, escrito o, si no lo está, el que infiere el compilador. */
function returnType(
  declaration: ts.SignatureDeclaration,
  checker: ts.TypeChecker,
): ts.TypeNode | undefined {
  if (declaration.type) {
    return declaration.type;
  }
  const signature = checker.getSignatureFromDeclaration(declaration);
  return signature
    ? checker.typeToTypeNode(
        checker.getReturnTypeOfSignature(signature),
        declaration,
        ts.NodeBuilderFlags.NoTruncation,
      )
    : undefined;
}

function isHidden(member: ts.ClassElement): boolean {
  if (member.name && ts.isPrivateIdentifier(member.name)) {
    return true;
  }
  const flags = ts.getCombinedModifierFlags(member as ts.Declaration);
  return (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !== 0;
}

/** Quita los cuerpos y las sobrecargas de implementación: sólo queda lo que se llama. */
function outlineMember(
  member: ts.ClassElement,
  checker: ts.TypeChecker,
  overloaded: boolean,
): ts.ClassElement | undefined {
  const f = ts.factory;
  if (ts.isConstructorDeclaration(member)) {
    if (overloaded && member.body) return undefined;
    return f.updateConstructorDeclaration(
      member,
      member.modifiers,
      plainParameters(member.parameters),
      undefined,
    );
  }
  if (ts.isMethodDeclaration(member)) {
    if (overloaded && member.body) return undefined;
    return f.updateMethodDeclaration(
      member,
      withoutExport(member.modifiers),
      member.asteriskToken,
      member.name,
      member.questionToken,
      member.typeParameters,
      member.parameters,
      returnType(member, checker),
      undefined,
    );
  }
  if (ts.isPropertyDeclaration(member)) {
    const type =
      member.type ??
      checker.typeToTypeNode(
        checker.getTypeAtLocation(member),
        member,
        ts.NodeBuilderFlags.NoTruncation,
      );
    return f.updatePropertyDeclaration(
      member,
      member.modifiers,
      member.name,
      member.questionToken ?? member.exclamationToken,
      type,
      undefined,
    );
  }
  if (ts.isGetAccessorDeclaration(member)) {
    return f.updateGetAccessorDeclaration(
      member,
      member.modifiers,
      member.name,
      member.parameters,
      member.type,
      undefined,
    );
  }
  if (ts.isSetAccessorDeclaration(member)) {
    return f.updateSetAccessorDeclaration(
      member,
      member.modifiers,
      member.name,
      member.parameters,
      undefined,
    );
  }
  return undefined;
}

function memberName(member: ts.ClassElement | ts.TypeElement): string {
  if (ts.isConstructorDeclaration(member)) return 'constructor';
  return member.name ? member.name.getText() : '';
}

/** Las propiedades y los métodos que tienen comentario propio, como una lista o como secciones. */
function memberDocs(
  owner: string,
  members: readonly (ts.ClassElement | ts.TypeElement)[],
  checker: ts.TypeChecker,
): string[] {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const member of members) {
    const name = memberName(member);
    if (!name || seen.has(name)) continue;
    const symbol = member.name ? checker.getSymbolAtLocation(member.name) : undefined;
    const doc = symbol
      ? documentation(symbol, checker)
      : ts.displayPartsToString(
          checker
            .getSignatureFromDeclaration(member as ts.SignatureDeclaration)
            ?.getDocumentationComment(checker),
        );
    if (!doc) continue;
    seen.add(name);
    parts.push(`### ${owner}.${name}\n`, prose(doc));
  }
  return parts;
}

function render(
  name: string,
  symbol: ts.Symbol,
  checker: ts.TypeChecker,
): { group: Group; text: string } {
  const declarations = symbol.getDeclarations() ?? [];
  const blocks: string[] = [];
  const extra: string[] = [];
  let group: Group | undefined;
  const functions = declarations.filter(ts.isFunctionDeclaration);
  for (const declaration of declarations) {
    if (ts.isFunctionDeclaration(declaration)) {
      if (functions.length > 1 && declaration.body) continue;
      group ??= 'functions';
      blocks.push(
        print(
          ts.factory.updateFunctionDeclaration(
            declaration,
            withoutExport(declaration.modifiers),
            declaration.asteriskToken,
            declaration.name,
            declaration.typeParameters,
            declaration.parameters,
            returnType(declaration, checker),
            undefined,
          ),
        ),
      );
    } else if (ts.isClassDeclaration(declaration)) {
      group ??= 'classes';
      const visible = declaration.members.filter((member) => !isHidden(member));
      const count = (kind: ts.SyntaxKind, key: string) =>
        visible.filter((m) => m.kind === kind && memberName(m) === key).length;
      const members = visible.flatMap((member) => {
        const outlined = outlineMember(member, checker, count(member.kind, memberName(member)) > 1);
        return outlined ? [outlined] : [];
      });
      blocks.push(
        print(
          ts.factory.updateClassDeclaration(
            declaration,
            withoutExport(declaration.modifiers),
            declaration.name,
            declaration.typeParameters,
            declaration.heritageClauses,
            members,
          ),
        ),
      );
      extra.push(...memberDocs(name, visible, checker));
    } else if (ts.isInterfaceDeclaration(declaration)) {
      group ??= 'interfaces';
      blocks.push(
        print(
          ts.factory.updateInterfaceDeclaration(
            declaration,
            withoutExport(declaration.modifiers),
            declaration.name,
            declaration.typeParameters,
            declaration.heritageClauses,
            declaration.members,
          ),
        ),
      );
      extra.push(...memberDocs(name, declaration.members, checker));
    } else if (ts.isTypeAliasDeclaration(declaration)) {
      group ??= 'types';
      blocks.push(
        print(
          ts.factory.updateTypeAliasDeclaration(
            declaration,
            withoutExport(declaration.modifiers),
            declaration.name,
            declaration.typeParameters,
            declaration.type,
          ),
        ),
      );
      if (ts.isTypeLiteralNode(declaration.type)) {
        extra.push(...memberDocs(name, declaration.type.members, checker));
      }
    } else if (ts.isVariableDeclaration(declaration)) {
      group ??= 'constants';
      const type =
        declaration.type ??
        checker.typeToTypeNode(
          checker.getTypeAtLocation(declaration),
          declaration,
          ts.NodeBuilderFlags.NoTruncation | ts.NodeBuilderFlags.MultilineObjectLiterals,
        );
      blocks.push(`const ${name}: ${type ? print(type, declaration) : 'unknown'};`);
    }
  }
  const parts = [
    `## ${name}\n`,
    code(blocks.join('\n\n')),
    prose(documentation(symbol, checker)),
    ...extra,
  ];
  return { group: group ?? 'constants', text: parts.filter(Boolean).join('\n') };
}

function renderEntry(
  entry: string,
  program: ts.Program,
  checker: ts.TypeChecker,
): { page: string; summary: string; missing: string[] } {
  const path = join(ROOT, 'ts', 'src', `${entry}.ts`);
  const source = program.getSourceFile(path);
  const module = source && checker.getSymbolAtLocation(source);
  if (!source || !module) {
    throw new Error(`No se encontró la entrada ${relative(ROOT, path)}`);
  }
  const sections: Record<Group, string[]> = {
    functions: [],
    classes: [],
    interfaces: [],
    types: [],
    constants: [],
  };
  const missing: string[] = [];
  const exports = checker
    .getExportsOfModule(module)
    .map((symbol) => ({ name: symbol.getName(), symbol }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const { name, symbol } of exports) {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const { group, text } = render(name, target, checker);
    sections[group].push(text);
    if (!documentation(target, checker)) {
      missing.push(`${specifier(entry)}.${name}`);
    }
  }
  const comment = fileComment(source);
  const page = [
    `${FRONT_MATTER}# \`${specifier(entry)}\`\n`,
    prose(comment),
    code(`import { ... } from '${specifier(entry)}';`),
    ...GROUPS.flatMap((group) => sections[group]),
  ];
  return {
    page: page.filter(Boolean).join('\n'),
    // La primera oración, como resumen para el índice.
    summary: comment.replace(/\s+/g, ' ').split(/(?<=\.) /)[0] ?? '',
    missing,
  };
}

function main(): number {
  const check = process.argv.slice(2).includes('--check');
  const configPath = join(ROOT, 'ts', 'tsconfig.json');
  const config = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );
  if (!config) {
    throw new Error(`No se pudo leer ${relative(ROOT, configPath)}`);
  }
  const roots = ENTRIES.map((entry) => join(ROOT, 'ts', 'src', `${entry}.ts`));
  const program = ts.createProgram(roots, config.options);
  const checker = program.getTypeChecker();

  const pages = new Map<string, { page: string; summary: string }>();
  const missing: string[] = [];
  for (const entry of ENTRIES) {
    const result = renderEntry(entry, program, checker);
    pages.set(entry, result);
    missing.push(...result.missing);
  }
  if (missing.length > 0) {
    console.error(['Sin comentario:', ...missing].join('\n  '));
    return 1;
  }
  if (check) {
    console.log('Todo lo público de TypeScript tiene comentario.');
    return 0;
  }
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const rows: string[] = [];
  for (const [entry, { page, summary }] of pages) {
    // Como en Python: el nombre del archivo es el de la entrada, con puntos.
    const file = `${specifier(entry).replace('/', '.')}.md`;
    writeFileSync(join(OUT, file), page, 'utf-8');
    rows.push(`| [\`${specifier(entry)}\`](${file}) | ${summary} |`);
  }
  let index = `${FRONT_MATTER}# Referencia de la API de TypeScript\n\n`;
  index += 'Sale de los comentarios del código, una página por entrada pública del paquete.\n\n';
  index += `| Entrada | Qué trae |\n|---|---|\n${rows.join('\n')}\n`;
  writeFileSync(join(OUT, 'index.md'), index, 'utf-8');
  console.log(`Referencia de TypeScript escrita en ${relative(ROOT, OUT)}`);
  return 0;
}

process.exit(main());
