import { tokenizer } from 'acorn';
import * as monaco from '../../node_modules/monaco-editor/esm/vs/editor/editor.main.js';

self.MonacoEnvironment = {
  getWorker: (_, label) => new Worker(label === 'javascript' || label === 'typescript' ? 'ts.worker.js' : 'editor.worker.js'),
};

const js = monaco.typescript.javascriptDefaults;
js.setCompilerOptions({ target: monaco.typescript.ScriptTarget.ESNext, allowJs: true, allowNonTsExtensions: true, lib: ['esnext', 'dom', 'dom.iterable'],
  module: monaco.typescript.ModuleKind.ESNext, moduleResolution: 100 /* bundler */, jsx: monaco.typescript.JsxEmit.Preserve, allowSyntheticDefaultImports: true });
// Zap reports syntax and runtime errors itself; the type checker is only used for completions.
js.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: true, noSuggestionDiagnostics: true });
js.setEagerModelSync(true);

monaco.editor.defineTheme('zap', {
  base: 'vs-dark', inherit: true,
  rules: [
    { token: '', foreground: 'ECECEC' },
    { token: 'comment', foreground: '8A8A8A' },
    { token: 'keyword', foreground: 'F7DF1E' },
    { token: 'number', foreground: 'FF9E64' },
    { token: 'number.hex', foreground: 'FF9E64' },
    { token: 'string', foreground: '8FD694' },
    { token: 'string.escape', foreground: 'C4EBC7' },
    { token: 'regexp', foreground: 'F28FAD' },
    { token: 'delimiter', foreground: 'A8A8A8' },
    { token: 'type.identifier', foreground: '7CC4FF' },
    { token: 'zap', foreground: '7CC4FF' },
  ],
  colors: {
    'editor.background': '#1c1c1c', 'editor.foreground': '#ececec',
    'editorLineNumber.foreground': '#5e5e5e', 'editorLineNumber.activeForeground': '#ececec',
    'editorCursor.foreground': '#f7df1e', 'editor.selectionBackground': '#5c5415', 'editor.inactiveSelectionBackground': '#3b370f',
    'editor.lineHighlightBackground': '#252525', 'editor.lineHighlightBorder': '#00000000',
    'editor.findMatchBackground': '#8a7c10', 'editor.findMatchHighlightBackground': '#5c541588',
    'editorBracketMatch.background': '#3b370f', 'editorBracketMatch.border': '#f7df1e',
    'editorWidget.background': '#2a2a2a', 'editorWidget.border': '#454545', 'widget.shadow': '#00000066',
    'editorSuggestWidget.selectedBackground': '#4a4312', 'editorSuggestWidget.highlightForeground': '#f7df1e', 'editorSuggestWidget.focusHighlightForeground': '#f7df1e',
    'list.hoverBackground': '#363636', 'input.background': '#1c1c1c', 'input.border': '#555555',
    focusBorder: '#f7df1e', 'inputOption.activeBackground': '#5c5415', 'inputOption.activeBorder': '#f7df1e',
    'editorError.foreground': '#ff6b5e', 'editorIndentGuide.background1': '#2e2e2e', 'editorIndentGuide.activeBackground1': '#555555',
    'scrollbarSlider.background': '#ffffff1f', 'scrollbarSlider.hoverBackground': '#ffffff33',
  },
});

export const colorize = (code) => monaco.editor.colorize(code, 'javascript', {});

export function createEditor(el, { onChange, fontSize = 13 }) {
  const editor = monaco.editor.create(el, {
    model: null, theme: 'zap', language: 'javascript',
    fontFamily: "'JetBrains Mono Variable', ui-monospace, Menlo, monospace", fontSize, lineHeight: 1.6, fontLigatures: false,
    minimap: { enabled: false }, automaticLayout: true, scrollBeyondLastLine: false, padding: { top: 14, bottom: 14 },
    tabSize: 2, renderLineHighlight: 'all', renderLineHighlightOnlyWhenFocus: true, overviewRulerLanes: 0, hideCursorInOverviewRuler: true,
    lineNumbersMinChars: 3, glyphMargin: false, folding: false, stickyScroll: { enabled: false }, fixedOverflowWidgets: true,
    bracketPairColorization: { enabled: false }, guides: { indentation: true }, smoothScrolling: true,
    occurrencesHighlight: 'off', codeLens: false, lightbulb: { enabled: 'off' }, unicodeHighlight: { ambiguousCharacters: false },
    find: { addExtraSpaceOnTop: true, seedSearchStringFromSelection: 'selection' }, wordWrap: 'off',
    colorDecorators: true, defaultColorDecorators: 'auto',
  });

  let model = null, base = null, globals = null, marks = null, names = null, jsx = false;

  const GLSL = [
    ['glsl-comment', /\/\/.*|\/\*[^]*?\*\//g],
    ['glsl-number', /(?<![\w.])(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[fu]?\b/gi],
    ['glsl-keyword', /\b(?:void|float|int|uint|bool|[biu]?vec[234]|mat[234](?:x[234])?|sampler\w+|const|in|out|inout|uniform|varying|struct|return|if|else|for|while|do|break|continue|discard|precision|highp|mediump|lowp|true|false)\b|^[ \t]*#\w+/gm],
    ['zap-global', /\b(?:fragColor|gl_\w+|time|resolution|mouse|frame|prev|i(?:Time|Resolution|Mouse|Frame|Channel0))\b/g],
  ];
  const at = (offset) => model.getPositionAt(offset);
  const mark = (from, to, name) => ({ range: monaco.Range.fromPositions(at(from), at(to)), options: { inlineClassName: name } });

  // Tint the names the template provides, except where the sketch declares its own, and the GLSL inside strings.
  const paint = () => {
    if (!model) return;
    const code = model.getValue(), found = [], shaders = [], own = new Set();
    if (jsx) {
      // The tokenizer below doesn't know JSX, so look for whole words instead.
      for (const m of code.replace(/\/\/.*|\/\*[^]*?\*\//g, (c) => ' '.repeat(c.length)).matchAll(/(?:\b(const|let|var|function|class)\s+)?(?<![.\w$'"-])([A-Za-z_$][\w$]*)(?![\w$'"-]|\s*:)/g)) {
        if (!names.has(m[2])) continue;
        if (m[1]) own.add(m[2]); else found.push({ value: m[2], start: m.index, end: m.index + m[2].length });
      }
    } else try {
      let before = '';
      for (const token of tokenizer(code, { ecmaVersion: 'latest', sourceType: 'script' })) {
        if (token.type.label === 'name' && names.has(token.value)) {
          if (/^(const|let|var|function|class)$/.test(before)) own.add(token.value);
          else if (before !== '.' && before !== '?.') found.push(token);
        } else if (token.type.label === 'template' && /\b(void\s+main|mainImage|gl_\w+|[iu]?vec[234])\b/.test(token.value ?? '')) shaders.push(token);
        before = token.value ?? token.type.label;
      }
    } catch { /* half-typed code: tint what came before it */ }
    const marks = found.filter((t) => !own.has(t.value)).map((t) => mark(t.start, t.end, 'zap-global'));
    for (const { start, end } of shaders) {
      const text = code.slice(start, end), taken = new Uint8Array(text.length);
      marks.push(mark(start, end, 'glsl'));
      for (const [name, pattern] of GLSL) for (const m of text.matchAll(pattern)) {
        if (taken[m.index]) continue;
        taken.fill(1, m.index, m.index + m[0].length);
        marks.push(mark(start + m.index, start + m.index + m[0].length, name));
      }
    }
    globals.set(marks);
  };

  return {
    monaco, editor,
    open(id, code, template) {
      model?.dispose();
      base = { content: template.types, filePath: `file:///zap/${template.id}.d.ts` };
      js.setExtraLibs([base]);
      jsx = !!template.jsx;
      names = new Set([...template.types.matchAll(/declare (?:var|function) (\w+)/g)].map((m) => m[1]));
      model = monaco.editor.createModel(code, 'javascript', monaco.Uri.parse(`file:///${id}/main.${jsx ? 'jsx' : 'js'}`));
      model.updateOptions({ tabSize: 2, insertSpaces: true, bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false } });
      model.setEOL(monaco.editor.EndOfLineSequence.LF);
      editor.setModel(model);
      globals = editor.createDecorationsCollection(); marks = editor.createDecorationsCollection();
      paint();
      model.onDidChangeContent(() => { paint(); onChange(); });
      editor.focus();
    },
    close() { model?.dispose(); model = null; editor.setModel(null); },
    /** Type definitions of the modules in use, for completions. */
    setTypes(files) { js.setExtraLibs([base, ...files.map((f) => ({ content: f.text, filePath: `file://${f.path}` }))]); },
    /** Adds an import below the ones already there. Returns the line it went on. */
    addImport(text) {
      const lines = model.getLinesContent();
      let after = 0, open = false;
      for (let i = 0; i < lines.length; i++) {
        if (/^import\b(?!\s*\()/.test(lines[i])) open = true;
        if (open) { if (/['"]\s*;?\s*(\/\/.*)?$/.test(lines[i])) { open = false; after = i + 1; } } else if (lines[i].trim() && !/^\s*(\/\/|\/\*|\*)/.test(lines[i])) break;
      }
      const gap = after || !lines[0]?.trim() ? '' : '\n';
      editor.pushUndoStop();
      editor.executeEdits('zap', [{ range: new monaco.Range(after + 1, 1, after + 1, 1), text: `${text}\n${gap}` }]);
      editor.pushUndoStop();
      return after + 1;
    },
    value: () => model?.getValue() ?? '',
    markError(error) {
      if (!model) return;
      const line = error?.line && Math.min(error.line, model.getLineCount());
      if (!line) { monaco.editor.setModelMarkers(model, 'zap', []); marks.clear(); return; }
      const column = Math.min(error.column ?? 1, model.getLineMaxColumn(line));
      const word = model.getWordAtPosition({ lineNumber: line, column });
      const from = word?.startColumn ?? Math.max(1, Math.min(column, model.getLineMaxColumn(line) - 1));
      monaco.editor.setModelMarkers(model, 'zap', [{
        severity: monaco.MarkerSeverity.Error, message: error.message,
        startLineNumber: line, endLineNumber: line, startColumn: from, endColumn: word?.endColumn ?? from + 1,
      }]);
      marks.set([{ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: 'error-line', lineNumberClassName: 'error-number' } }]);
    },
    jump(line, column = 1) {
      editor.setPosition({ lineNumber: line, column });
      editor.revealLineInCenterIfOutsideViewport(line);
      editor.focus();
    },
    action(id) { editor.focus(); editor.getAction(id)?.run(); },
    trigger(id) { editor.focus(); editor.trigger('menu', id, null); },
    hasFocus: () => editor.hasWidgetFocus(),
    zoom(by) {
      const size = Math.min(28, Math.max(10, editor.getOption(monaco.editor.EditorOption.fontSize) + by));
      editor.updateOptions({ fontSize: size });
      return size;
    },
  };
}
