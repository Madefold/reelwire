/** The fonts that come with the editor. Each is cut into parts, one per alphabet, and a part is only loaded when a text has its letters. */
export interface FontFile { family: string; url: string; weight?: string; style?: string; /** "latin" is the part every text needs. */ part: string; /** The letters in it, written as in CSS. */ range: string }

const files = import.meta.glob<string>(['/node_modules/@fontsource-variable/{inter,instrument-sans,montserrat}/files/*-wght-normal.woff2', '/node_modules/@fontsource/{anton,bebas-neue}/files/*-400-normal.woff2', '/node_modules/@fontsource/poppins/files/*-{500,800}-normal.woff2', '/node_modules/@fontsource/{caveat,playfair-display,space-mono}/files/*-700-normal.woff2', '/node_modules/@fontsource/playfair-display/files/*-700-italic.woff2'], { query: '?url', import: 'default', eager: true, exhaustive: true });
const ranges = import.meta.glob<Record<string, string>>('/node_modules/@fontsource{-variable,}/{inter,instrument-sans,montserrat,anton,bebas-neue,poppins,caveat,playfair-display,space-mono}/unicode.json', { import: 'default', eager: true, exhaustive: true });
const NAMES: Record<string, string> = { inter: 'Inter', 'instrument-sans': 'Instrument Sans', montserrat: 'Montserrat', anton: 'Anton', 'bebas-neue': 'Bebas Neue', poppins: 'Poppins', caveat: 'Caveat', 'playfair-display': 'Playfair Display', 'space-mono': 'Space Mono' };
/** Fonts with one weight answer for all of them. Otherwise the browser smears them to make them look bold. */
const WEIGHTS: Record<string, string> = { 'instrument-sans': '400 700', 'poppins 500': '100 650', 'poppins 800': '651 900' };

export const FONT_FILES: FontFile[] = Object.entries(files).map(([path, url]) => {
  const [, folder, slug, name] = path.match(/(.*\/([\w-]+))\/files\/(.+)\.woff2$/)!, [, part, weight, style] = name.slice(slug.length + 1).match(/^([a-z-]+)-(\w+)-(normal|italic)$/)!;
  return { family: NAMES[slug], url, part, range: ranges[`${folder}/unicode.json`][part], style, weight: WEIGHTS[slug] ?? WEIGHTS[`${slug} ${weight}`] ?? '100 900' };
});
