import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type DefaultTheme, defineConfig } from 'vitepress';

// El sitio se arma con los mismos Markdown que se leen en GitHub, sin moverlos. La raíz de las
// fuentes es la raíz del repositorio, y `sitePath` dice en qué dirección queda cada archivo.

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GITHUB = 'https://github.com/PabloAlaniz/omniwebhook';

// Los archivos de fuera de `docs/` que también son páginas del sitio.
const OUTSIDE: Record<string, string> = {
  'spec/SPEC.md': 'especificacion',
  'spec/SPEC.en.md': 'en/especificacion',
  'CONTRIBUTING.md': 'contribuir',
  'CONTRIBUTING.en.md': 'en/contribuir',
  'SECURITY.md': 'seguridad',
  'SECURITY.en.md': 'en/seguridad',
  'examples/README.md': 'ejemplos',
  'examples/README.en.md': 'en/ejemplos',
};

/** La dirección de un archivo del repositorio dentro del sitio, o `null` si no es una página. */
function sitePath(file: string): string | null {
  if (file in OUTSIDE) return OUTSIDE[file] as string;
  if (!file.startsWith('docs/') || !file.endsWith('.md')) return null;
  const page = file.slice('docs/'.length, -'.md'.length);
  // El índice de una carpeta se llama README para que GitHub lo muestre al entrar en ella.
  return page.replace(/(^|\/)README$/, '$1index');
}

/**
 * El archivo del repositorio del que sale una página. Al armar las páginas llega su dirección
 * en el sitio; al armar el índice de búsqueda, el archivo mismo.
 */
function sourceOf(page: string): string {
  if (page in OUTSIDE || page.startsWith('docs/')) return page;
  const outside = Object.entries(OUTSIDE).find(([, target]) => `${target}.md` === page);
  if (outside) return outside[0];
  const readme = `docs/${page.replace(/(^|\/)index\.md$/, '$1README.md')}`;
  return existsSync(resolve(REPO, `docs/${page}`)) ? `docs/${page}` : readme;
}

/** Adónde lleva en el sitio un enlace escrito en `from`, que es relativo al repositorio. */
function resolveLink(from: string, href: string): string {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#|\/)/i.test(href)) return href;
  const [target = '', hash = ''] = href.split('#', 2);
  const file = posix.normalize(posix.join(posix.dirname(from), target));
  const anchor = hash ? `#${hash}` : '';

  // Un enlace a algo que no existe corta la construcción del sitio.
  if (!existsSync(resolve(REPO, file))) {
    throw new Error(`${from}: el enlace «${href}» no lleva a ningún archivo`);
  }
  const clean = file.replace(/\/$/, '');
  const isDirectory = statSync(resolve(REPO, clean)).isDirectory();
  // Una carpeta lleva a su índice; desde una página en inglés, al índice en inglés si lo hay.
  const english = from.startsWith('docs/en/') || from.endsWith('.en.md');
  const candidates = isDirectory
    ? [
        ...(english
          ? [`${clean}/README.en.md`, `${clean.replace(/^docs(\/|$)/, 'docs/en$1')}/README.md`]
          : []),
        `${clean}/README.md`,
      ]
    : [clean];
  const source = candidates.find((path) => existsSync(resolve(REPO, path)));
  const page = source ? sitePath(source) : null;
  if (page !== null) return `/${page.replace(/(^|\/)index$/, '$1')}${anchor}`;
  // Lo que no es una página (código, vectores, carpetas) se lee en GitHub.
  return `${GITHUB}/${isDirectory ? 'tree' : 'blob'}/main/${clean}${anchor}`;
}

function title(file: string): string {
  const heading = readFileSync(resolve(REPO, file), 'utf8').match(/^# (.+)$/m);
  return heading?.[1] ?? file;
}

function decisions(folder: string): DefaultTheme.SidebarItem[] {
  return readdirSync(resolve(REPO, folder))
    .filter((name) => /^\d{4}-.*\.md$/.test(name))
    .sort()
    .map((name) => ({
      text: title(`${folder}/${name}`),
      link: `/${sitePath(`${folder}/${name}`)}`,
    }));
}

// El menú es uno solo: cada entrada lleva su texto en español y en inglés.
type Entry = [es: string, en: string, link: string];
type Group = { es: string; en: string; collapsed?: boolean; entries: Entry[] };

const MENU: Group[] = [
  {
    es: 'Empezar',
    en: 'Start here',
    entries: [
      ['Primeros pasos', 'Getting started', 'primeros-pasos'],
      ['Diagnóstico', 'Troubleshooting', 'diagnostico'],
      ['Glosario', 'Glossary', 'glosario'],
    ],
  },
  {
    es: 'Recibir',
    en: 'Receiving',
    entries: [
      ['Cómo funciona', 'How it works', 'recibir'],
      ['El cuerpo crudo y tu framework', 'The raw body and your framework', 'recibir/frameworks'],
      ['Esquemas de firma', 'Signature schemes', 'recibir/esquemas'],
      ['Datos por emisor', 'Details per sender', 'recibir/proveedores'],
      ['Almacenes de reservas', 'Idempotency stores', 'recibir/almacenes'],
      ['Qué responder', 'What to respond', 'recibir/resultados'],
      ['Validar el payload y medir', 'Validating and measuring', 'recibir/validar-y-medir'],
    ],
  },
  {
    es: 'Emitir',
    en: 'Sending',
    entries: [
      ['Cómo funciona', 'How it works', 'emitir'],
      ['La bandeja de salida', 'The outbox', 'emitir/bandeja-de-salida'],
      ['Suscripciones', 'Subscriptions', 'emitir/suscripciones'],
      ['Destinos caídos', 'Endpoints that are down', 'emitir/salud-de-destinos'],
      ['Estados y reintentos', 'States and retries', 'emitir/estados-y-reintentos'],
      ['Política de URLs de destino', 'Destination URL policy', 'emitir/seguridad-de-destinos'],
      ['El registro de entregas', 'The delivery ledger', 'emitir/registro-de-entregas'],
      ['La firma', 'Signing', 'emitir/firma'],
      ['Cabeceras, tamaño y respuesta', 'Headers, size and response', 'emitir/limites'],
    ],
  },
  {
    es: 'Herramientas',
    en: 'Tools',
    entries: [
      ['Probar tu integración', 'Testing your integration', 'probar'],
      ['Línea de comandos', 'Command line', 'cli'],
      ['Telemetría', 'Telemetry', 'telemetria'],
      ['Ejemplos', 'Examples', 'ejemplos'],
      ['Sincrónico o asincrónico, en Python', 'Sync or async, in Python', 'python-sync-async'],
    ],
  },
  {
    es: 'Referencia',
    en: 'Reference',
    entries: [
      ['Especificación', 'Specification', 'especificacion'],
      ['API de TypeScript', 'TypeScript API (in Spanish)', '/api/ts/'],
      ['API de Python', 'Python API (in Spanish)', '/api/python/'],
      ['Compatibilidad', 'Compatibility', 'compatibilidad'],
      ['Seguridad', 'Security', 'seguridad'],
      ['Registro de cambios', 'Changelog', `${GITHUB}/blob/main/CHANGELOG.md`],
    ],
  },
  {
    es: 'Mantenimiento',
    en: 'Maintenance',
    collapsed: true,
    entries: [
      ['Contribuir', 'Contributing', 'contribuir'],
      [
        'Agregar un esquema de firma',
        'Adding a signature scheme',
        'mantenimiento/agregar-un-esquema',
      ],
      ['Publicar una versión', 'Publishing a version', 'mantenimiento/publicar'],
      ['Hoja de ruta', 'Roadmap', 'mantenimiento/roadmap'],
      ['Criterios de la 1.0', '1.0 criteria', 'mantenimiento/criterios-1.0'],
    ],
  },
];

function sidebar(language: 'es' | 'en'): DefaultTheme.SidebarItem[] {
  const prefix = language === 'es' ? '/' : '/en/';
  const groups: DefaultTheme.SidebarItem[] = MENU.map((group) => ({
    text: group[language],
    collapsed: group.collapsed,
    items: group.entries.map(([es, en, link]) => ({
      text: language === 'es' ? es : en,
      // La referencia de la API es una sola, sin traducción: su enlace no lleva idioma.
      link: /^(https:|\/)/.test(link) ? link : `${prefix}${link}`,
    })),
  }));
  const folder = language === 'es' ? 'docs/adr' : 'docs/en/adr';
  // Las decisiones van antes del mantenimiento, y salen de los archivos que haya.
  groups.splice(groups.length - 1, 0, {
    text: language === 'es' ? 'Decisiones de arquitectura' : 'Architecture decisions',
    collapsed: true,
    items: [
      { text: language === 'es' ? 'Índice' : 'Index', link: `${prefix}adr/` },
      ...decisions(folder),
    ],
  });
  return groups;
}

// Dos bloques seguidos, uno en cada lenguaje, son el mismo ejemplo: se muestran en pestañas.
const LANGUAGES: Record<string, string> = { ts: 'TypeScript', python: 'Python' };

export default defineConfig({
  title: 'omniwebhook',
  base: '/omniwebhook/',
  srcDir: '../',
  outDir: './.vitepress/dist',
  cacheDir: './.vitepress/cache',
  cleanUrls: true,
  lastUpdated: true,

  // Sólo son páginas las guías, la especificación y los archivos de `OUTSIDE`.
  srcExclude: [
    'README*.md',
    'CHANGELOG.md',
    'CODE_OF_CONDUCT*.md',
    '.github/**',
    'ts/**',
    'python/**',
    'go/**',
    'tools/**',
    'spec/vectors/**',
    'examples/*/**',
  ],
  rewrites: (file) => {
    const page = sitePath(file);
    return page === null ? file : `${page}.md`;
  },

  // Las páginas generadas no tienen un archivo que editar ni una fecha propia.
  transformPageData(pageData) {
    if (pageData.relativePath.startsWith('api/')) {
      pageData.frontmatter.editLink = false;
      pageData.frontmatter.lastUpdated = false;
    }
  },

  markdown: {
    config(md) {
      md.core.ruler.push('language_pairs', (state) => {
        const grouped: typeof state.tokens = [];
        for (let index = 0; index < state.tokens.length; index++) {
          const first = state.tokens[index];
          const second = state.tokens[index + 1];
          const pair =
            first?.type === 'fence' &&
            second?.type === 'fence' &&
            first.info.trim() in LANGUAGES &&
            second.info.trim() in LANGUAGES &&
            first.info.trim() !== second.info.trim();
          if (!first) continue;
          if (!pair || !second) {
            grouped.push(first);
            continue;
          }
          const open = new state.Token('container_code-group_open', 'div', 1);
          const close = new state.Token('container_code-group_close', 'div', -1);
          open.block = true;
          close.block = true;
          for (const fence of [first, second]) {
            fence.info = `${fence.info.trim()} [${LANGUAGES[fence.info.trim()]}]`;
          }
          grouped.push(open, first, second, close);
          index++;
        }
        state.tokens = grouped;
      });

      // Los enlaces se escriben relativos al archivo, como los resuelve GitHub. Acá se
      // traducen a la dirección del sitio, o a GitHub si apuntan a algo que no es una página.
      const render = md.renderer.rules.link_open;
      md.renderer.rules.link_open = (tokens, index, options, env, self) => {
        const token = tokens[index];
        const href = token?.attrGet('href');
        if (token && href && typeof env.relativePath === 'string') {
          token.attrSet('href', resolveLink(sourceOf(env.relativePath), href));
        }
        return render
          ? render(tokens, index, options, env, self)
          : self.renderToken(tokens, index, options);
      };
    },
  },

  locales: {
    root: {
      label: 'Español',
      lang: 'es',
      description: 'Webhooks firmados que se emiten y se reciben igual en cualquier stack.',
      themeConfig: {
        nav: [
          { text: 'Primeros pasos', link: '/primeros-pasos' },
          { text: 'Recibir', link: '/recibir' },
          { text: 'Emitir', link: '/emitir' },
          { text: 'Especificación', link: '/especificacion' },
        ],
        sidebar: sidebar('es'),
        outline: { label: 'En esta página', level: [2, 3] },
        docFooter: { prev: 'Anterior', next: 'Siguiente' },
        lastUpdated: { text: 'Última actualización' },
        editLink: {
          pattern: `${GITHUB}/edit/main/:path`,
          text: 'Editar esta página en GitHub',
        },
        darkModeSwitchLabel: 'Apariencia',
        lightModeSwitchTitle: 'Cambiar al tema claro',
        darkModeSwitchTitle: 'Cambiar al tema oscuro',
        sidebarMenuLabel: 'Menú',
        returnToTopLabel: 'Volver arriba',
        langMenuLabel: 'Cambiar de idioma',
        skipToContentLabel: 'Saltar al contenido',
        notFound: {
          title: 'Página no encontrada',
          quote: 'La dirección cambió o nunca existió.',
          linkLabel: 'Ir al inicio',
          linkText: 'Volver al inicio',
        },
      },
    },
    en: {
      label: 'English',
      lang: 'en',
      link: '/en/',
      description: 'Signed webhooks, sent and received the same way on any stack.',
      themeConfig: {
        nav: [
          { text: 'Getting started', link: '/en/primeros-pasos' },
          { text: 'Receiving', link: '/en/recibir' },
          { text: 'Sending', link: '/en/emitir' },
          { text: 'Specification', link: '/en/especificacion' },
        ],
        sidebar: sidebar('en'),
        outline: { level: [2, 3] },
        editLink: {
          pattern: `${GITHUB}/edit/main/:path`,
          text: 'Edit this page on GitHub',
        },
      },
    },
  },

  themeConfig: {
    socialLinks: [{ icon: 'github', link: GITHUB }],
    search: {
      provider: 'local',
      options: {
        locales: {
          root: {
            translations: {
              button: { buttonText: 'Buscar', buttonAriaLabel: 'Buscar' },
              modal: {
                displayDetails: 'Mostrar el detalle',
                resetButtonTitle: 'Borrar la búsqueda',
                backButtonTitle: 'Cerrar la búsqueda',
                noResultsText: 'Sin resultados para',
                footer: {
                  selectText: 'elegir',
                  navigateText: 'moverse',
                  closeText: 'cerrar',
                },
              },
            },
          },
        },
      },
    },
  },
});
