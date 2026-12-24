const NAMES: Record<string, string> = { avc: 'H.264', hevc: 'HEVC' };
const called = (codec?: string | null) => (codec ? NAMES[codec] ?? codec.toUpperCase() : 'an unknown format');

/** What is said about a file the browser cannot play, with a way out. A browser without H.264 and AAC cannot be helped by converting to them. */
export const cannotPlay = (name: string, codec: string | null | undefined, to: string) => `"${name}" uses ${called(codec)}, which this browser cannot play. ${codec === 'avc' || codec === 'aac' ? 'Open Reelwire in Chrome or Edge instead.' : `Convert it to ${to} first.`}`;
export const withoutSound = (name: string, codec: string | null | undefined) => `The sound of "${name}" uses ${called(codec)}, which this browser cannot play, so the video has no sound here.`;
