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

const sidebarEs: DefaultTheme.SidebarItem[] = [
  {
    text: 'Guías',
    items: [
      { text: 'Recibir', link: '/recibir' },
      { text: 'Emitir', link: '/emitir' },
      { text: 'Telemetría', link: '/telemetria' },
      { text: 'Ejemplos', link: '/ejemplos' },
    ],
  },
  {
    text: 'Referencia',
    items: [
      { text: 'Especificación', link: '/especificacion' },
      { text: 'Compatibilidad', link: '/compatibilidad' },
      { text: 'Seguridad', link: '/seguridad' },
      { text: 'Registro de cambios', link: `${GITHUB}/blob/main/CHANGELOG.md` },
    ],
  },
  {
    text: 'Decisiones de arquitectura',
    collapsed: true,
    items: [{ text: 'Índice', link: '/adr/' }, ...decisions('docs/adr')],
  },
  {
    text: 'El proyecto',
    items: [
      { text: 'Contribuir', link: '/contribuir' },
      { text: 'Agregar un esquema de firma', link: '/agregar-un-esquema' },
      { text: 'Publicar una versión', link: '/publicar' },
      { text: 'Hoja de ruta', link: '/roadmap' },
      { text: 'Criterios de la 1.0', link: '/criterios-1.0' },
    ],
  },
];

const sidebarEn: DefaultTheme.SidebarItem[] = [
  {
    text: 'Guides',
    items: [
      { text: 'Receiving', link: '/en/recibir' },
      { text: 'Sending', link: '/en/emitir' },
      { text: 'Telemetry', link: '/en/telemetria' },
      { text: 'Examples', link: '/en/ejemplos' },
    ],
  },
  {
    text: 'Reference',
    items: [
      { text: 'Specification', link: '/en/especificacion' },
      { text: 'Compatibility', link: '/en/compatibilidad' },
      { text: 'Security', link: '/en/seguridad' },
      { text: 'Changelog', link: `${GITHUB}/blob/main/CHANGELOG.md` },
    ],
  },
  {
    text: 'Architecture decisions',
    collapsed: true,
    items: [{ text: 'Index', link: '/en/adr/' }, ...decisions('docs/en/adr')],
  },
  {
    text: 'The project',
    items: [
      { text: 'Contributing', link: '/en/contribuir' },
      { text: 'Adding a signature scheme', link: '/en/agregar-un-esquema' },
      { text: 'Publishing a version', link: '/en/publicar' },
      { text: 'Roadmap', link: '/en/roadmap' },
      { text: '1.0 criteria', link: '/en/criterios-1.0' },
    ],
  },
];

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
    'tools/**',
    'spec/vectors/**',
    'examples/*/**',
  ],
  rewrites: (file) => {
    const page = sitePath(file);
    return page === null ? file : `${page}.md`;
  },

  markdown: {
    config(md) {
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
          { text: 'Recibir', link: '/recibir' },
          { text: 'Emitir', link: '/emitir' },
          { text: 'Especificación', link: '/especificacion' },
        ],
        sidebar: sidebarEs,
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
          { text: 'Receiving', link: '/en/recibir' },
          { text: 'Sending', link: '/en/emitir' },
          { text: 'Specification', link: '/en/especificacion' },
        ],
        sidebar: sidebarEn,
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
