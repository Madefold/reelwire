/** Hindi mixed with English and written in Latin letters, the way most people in India type it. */
export const HINGLISH = 'hi-Latn';
const COMMON = 'en hi-Latn hi es pt fr de it id ar ja ko zh ru tr bn ta te mr ur'.split(' ');
const REST = 'pl ca nl sv fi vi he uk el ms cs ro da hu no th hr bg lt la mi ml cy sk fa lv sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su'.split(' ');
const names = new Intl.DisplayNames(['en'], { type: 'language' });
export const languageName = (code: string) => (code === HINGLISH ? 'Hinglish' : code === 'auto' || !code ? 'Detect language' : names.of(code) ?? code);
/** What a person can choose. The first ones are asked for most, the others follow by name. */
export const LANGUAGES: { id: string; name: string; note?: string }[] = [{ id: 'auto', name: 'Detect language' }, ...COMMON.map(id => ({ id, name: languageName(id), ...(id === HINGLISH ? { note: 'Aaj ki video mein' } : id === 'hi' ? { note: 'आज की वीडियो में' } : {}) })), ...REST.map(id => ({ id, name: languageName(id) })).sort((a, b) => a.name.localeCompare(b.name))];

export type Size = 'quick' | 'better' | 'hinglish';
/** The speech models. They are loaded from their public pages, always in the version that was tested. `mb` is what has to be downloaded once. */
export const MODELS: Record<Size, { repo: string; revision: string; dtype: string | Record<string, string>; mb: number }> = {
  quick: { repo: 'onnx-community/whisper-base_timestamped', revision: '608c49e61301901684bc36cac8f74b95ff6b5a8e', dtype: 'q8', mb: 80 },
  better: { repo: 'onnx-community/whisper-small_timestamped', revision: '65caa70f294b46e1c33ff820aae6b16d048ab818', dtype: 'q8', mb: 250 },
  hinglish: { repo: 'di12355/whisper-hinglish-swift-onnx', revision: '6118804d83d1b63f01f57654f1d9809174e7d7fe', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, mb: 135 },
};
/** The library asks for the newest version of some small files, whatever version it was told. This is the same file in the tested version, which may be stored already. */
export function tested(url: string): string { const m = Object.values(MODELS).find(m => url.includes(`/${m.repo}/resolve/main/`)); return m ? url.replace('/resolve/main/', `/resolve/${m.revision}/`) : url; }
/** The quick model is good at English. Other languages need the larger one. */
export const modelFor = (language: string, accurate?: boolean): Size => (language === HINGLISH ? 'hinglish' : accurate ?? !language.startsWith('en') ? 'better' : 'quick');
/** Models tidy speech up and leave "um" out. A line in front that has them makes them write down what was really said. */
export const HINTS: Record<string, string> = { en: 'Um, so, uh, I was, like, hmm, you know, uhm, the the thing.' };
