/*
* Which toolbar menu/panel is open: only one at a time, so opening one closes the previous.
* Names: 'sun' | 'materials' | 'bill' | 'rooms' | 'share' | 'render' | 'objects' | 'users' | 'object' (VR
* product card of the selected piece, xr-ui/VRObjectPanel.jsx) (null = none). Per device, never synced.
* perfOpen: performance stats (DOM PerfPanel, and the stats panel of the VR wrist menu), independent of
* the other panels (it stays while they open and close), EXCEPT on phones (same breakpoint as the css):
* there it and the other panels close each other, there is no room for both.
* vrMapOpen: the minimap on the VR palm (xr-ui/VRMinimap.jsx, wrist "map" button), like the stats panel.
* wireframe: debug view, the whole scene drawn as wireframe (scene/perf/Wireframe.jsx).
* xrFoveation: VR foveation (0..1: higher = view edges drawn at lower resolution), per device, changed live from
* the wrist "Fov" button (applied in WristMenu.jsx). Default 1: on the Quest 2 it saves ~1.4 ms per frame vs 0.5
* (31/10), what it takes to get close to 72 Hz; the user can trade it back for sharper edges.
* theme: ui color theme (tokens.css), per device in localStorage: 'dark' (default, blue) | 'warm' (light);
* applied as html[data-theme], also at load (main.jsx imports the store before the first render).
*/
const FOVEATIONS = [1, 0.75, 0.5];
const next = (list, value) => list[(list.indexOf(value) + 1) % list.length];
const THEME_KEY = 'ioroom.theme';
const THEMES = ['dark', 'warm'];
const applyTheme = (theme) => {
    if (typeof document === 'undefined') return;
    if (theme === 'dark') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
};
const savedTheme = () => {
    try { const theme = localStorage.getItem(THEME_KEY); return THEMES.includes(theme) ? theme : 'dark'; }
    catch { return 'dark'; }
};
const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;

export const createPanelSlice = (set) => ({
    openPanel: null,
    perfOpen: false,
    wireframe: false,

    // Opens `name`, or closes it if it is already the open one
    togglePanel: (name) => set((state) => {
        const openPanel = state.openPanel === name ? null : name;
        return { openPanel, perfOpen: openPanel != null && isPhone() ? false : state.perfOpen };
    }),

    togglePerf: () => set((state) => {
        const perfOpen = !state.perfOpen;
        return { perfOpen, openPanel: perfOpen && isPhone() ? null : state.openPanel };
    }),

    toggleWireframe: () => set((state) => ({ wireframe: !state.wireframe })),

    vrMapOpen: false,
    toggleVrMap: () => set((state) => ({ vrMapOpen: !state.vrMapOpen })),

    xrFoveation: FOVEATIONS[0],
    cycleXrFoveation: () => set((state) => ({ xrFoveation: next(FOVEATIONS, state.xrFoveation) })),

    theme: (() => { const theme = savedTheme(); applyTheme(theme); return theme; })(),
    toggleTheme: () => set((state) => {
        const theme = state.theme === 'dark' ? 'warm' : 'dark';
        applyTheme(theme);
        try { localStorage.setItem(THEME_KEY, theme); } catch { /* private mode: this page view only */ }
        return { theme };
    }),

    // Opens `name` (closing the open one), never toggles it off
    showPanel: (name) => set({ openPanel: name }),

    closePanel: () => set({ openPanel: null })
});
