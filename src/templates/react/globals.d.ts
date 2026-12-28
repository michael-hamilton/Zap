type R = typeof import('react');
declare var React: R;
declare var useState: R['useState'];
declare var useEffect: R['useEffect'];
declare var useLayoutEffect: R['useLayoutEffect'];
declare var useRef: R['useRef'];
declare var useMemo: R['useMemo'];
declare var useCallback: R['useCallback'];
declare var useReducer: R['useReducer'];
declare var useContext: R['useContext'];
declare var createContext: R['createContext'];
declare var Fragment: R['Fragment'];
declare var memo: R['memo'];
/** Shows a component in the output: `render(<App />)`. */
declare function render(element: import('react').ReactNode): void;
/** Adds styles to the page: css`button { color: gold }`. */
declare function css(styles: TemplateStringsArray, ...values: unknown[]): void;
/** Runs a function every frame while the component is on screen. `t` is seconds since the start. */
declare function useLoop(update: (t: number, dt: number, frame: number) => void): void;
