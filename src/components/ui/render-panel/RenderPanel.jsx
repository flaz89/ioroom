import CircleButton from '../circle-button/CircleButton';
import { useStore } from '../../../store/appStore';
import { svg } from '../../../utils/svg-logos';
import { SSGI_QUALITIES, RENDER_RANGES, QUALITY_PRESETS, RENDER_PRESET_CHOICES, RESOLUTION_CHOICES, MAX_DPR, currentQualityLevel } from '../../../store/slices/settingSlice';
import { LOOK_RANGES } from '../../../store/slices/lookSlice';
import { isAdmin } from '../../../sync/roomSync';
import './render-panel.css';

// Sliders of the numeric settings, each shown under the switch it belongs to (`after`)
const SLIDERS = [
    { key: 'giIntensity', label: 'GI intensity', after: 'ssgi', format: (value) => value.toFixed(1) },
    { key: 'aoIntensity', label: 'Ambient occlusion', after: 'ssgi', format: (value) => value.toFixed(1) },
    { key: 'ssrIntensity', label: 'Reflection intensity', after: 'ssr', format: (value) => value.toFixed(2) }
];

// Look of the environment (store look, lookSlice.js): shared with the room, owner only
const LOOK_SLIDERS = [
    { key: 'exposure', label: 'Exposure', hint: 'Overall brightness (tone mapping exposure)' },
    { key: 'environment', label: 'Environment light', hint: 'Reflections and fill light from the environment map' }
];

// One row per render setting (store settings, settingSlice.js RENDER_DEFAULTS), in pipeline order.
// `needs`: another setting this one only works with (shown disabled otherwise).
const ROWS = [
    { key: 'ssgi', label: 'Global illumination', hint: 'SSGI: indirect light and ambient occlusion, every frame' },
    { key: 'denoise', label: 'Denoise GI', hint: 'Smooths the GI grain (temporal + spatial denoise)', needs: 'ssgi' },
    { key: 'ssr', label: 'Reflections', hint: 'SSR: glossy surfaces reflect what is on screen' },
    { key: 'lightProbes', label: 'Light probes', hint: 'Experimental: baked GI, rebuilt after each change' }
];

/*
* "Rendering" button of the settings group: a panel to switch the render effects on and off live and tune
* them (GI quality preset, GI and reflection intensity), to see what each one adds and costs (open the
* Performance panel alongside). Values are per device (settingSlice.js). A knob is shown only while its
* effect is on.
* The effects run on the desktop WebGPU renderer only: elsewhere (WebGL fallback, XR) the panel says so and
* the switches only take effect there.
* The owner also gets the LOOK of the environment (exposure, environment light): saved in the environment and
* shared with everyone, VR included (lookSlice.js), unlike the device settings above.
*/
export default function RenderPanel() {
    // Open state shared with the other toolbar panels: only one open at a time (store/slices/panelSlice.js)
    const isOpen = useStore((state) => state.openPanel === 'render');
    const togglePanel = useStore((state) => state.togglePanel);
    const settings = useStore((state) => state.settings);
    const toggleRenderSetting = useStore((state) => state.toggleRenderSetting);
    const setRenderSetting = useStore((state) => state.setRenderSetting);
    const isWebGPU = useStore((state) => state.renderer.backend === 'webgpu');
    const look = useStore((state) => state.look);
    const setLook = useStore((state) => state.setLook);
    const setRenderPreset = useStore((state) => state.setRenderPreset);
    const setRenderResolution = useStore((state) => state.setRenderResolution);
    const autoDpr = useStore((state) => state.autoDpr);
    // what Auto has chosen right now, shown next to "Auto" (the quality level whose switches match)
    const autoLevel = currentQualityLevel(settings);
    const presetLabel = (choice) => {
        if (choice === 'auto') return autoLevel ? `Auto (${QUALITY_PRESETS[autoLevel].label})` : 'Auto';
        if (choice === 'custom') return 'Custom';
        return QUALITY_PRESETS[choice].label;
    };

    return (
        <div className="render-control">
            <CircleButton svg={svg.render} onClick={() => togglePanel('render')} isActive={isOpen} title="Rendering" />
            {isOpen && (
                <div className="render-panel">
                    <span className="render-title">Rendering</span>
                    {!isWebGPU && <span className="render-note">These effects need WebGPU: not active on this renderer.</span>}
                    {/* quality preset: sets the switches below together (Custom = changed by hand) */}
                    <div className="render-knob render-knob--flush" title="Auto turns the costliest effects off by itself if the frame rate stays below 30 fps">
                        <span>Quality</span>
                        <select value={settings.renderPreset} onChange={(event) => setRenderPreset(event.target.value)}>
                            {RENDER_PRESET_CHOICES.map((choice) => (
                                // Custom is a state, not a pick: listed only while it is the current one
                                (choice !== 'custom' || settings.renderPreset === 'custom') &&
                                    <option key={choice} value={choice}>{presetLabel(choice)}</option>
                            ))}
                        </select>
                    </div>
                    {/* resolution (canvas pixel ratio): Auto follows the frame rate, or forced */}
                    <div className="render-knob render-knob--flush" title="Auto lowers the resolution by itself (after the effects) if the frame rate stays below 30 fps">
                        <span>Resolution</span>
                        <select value={settings.renderResolution} onChange={(event) => setRenderResolution(event.target.value)}>
                            {RESOLUTION_CHOICES.filter((choice) => choice === 'auto' || Number(choice) <= MAX_DPR).map((choice) => (
                                <option key={choice} value={choice}>{choice === 'auto' ? `Auto (${autoDpr}x)` : `${choice}x`}</option>
                            ))}
                        </select>
                    </div>
                    {ROWS.map(({ key, label, hint, needs }) => {
                        const isDisabled = needs != null && !settings[needs];
                        return (
                            <div key={key} className="render-group">
                                <label className={`render-row${isDisabled ? ' is-disabled' : ''}`} title={hint}>
                                    <input type="checkbox" checked={settings[key]} disabled={isDisabled}
                                        onChange={() => toggleRenderSetting(key)} />
                                    <span>{label}</span>
                                </label>
                                {/* GI quality preset */}
                                {key === 'ssgi' && settings.ssgi && (
                                    <div className="render-knob">
                                        <span>GI quality</span>
                                        <select value={settings.ssgiQuality} onChange={(event) => setRenderSetting('ssgiQuality', event.target.value)}>
                                            {Object.entries(SSGI_QUALITIES).map(([id, { label: name }]) => <option key={id} value={id}>{name}</option>)}
                                        </select>
                                    </div>
                                )}
                                {SLIDERS.filter((slider) => slider.after === key && settings[key]).map((slider) => (
                                    <div key={slider.key} className="render-knob">
                                        <span>{slider.label} <b>{slider.format(settings[slider.key])}</b></span>
                                        <input type="range" {...RENDER_RANGES[slider.key]} value={settings[slider.key]}
                                            onChange={(event) => setRenderSetting(slider.key, Number(event.target.value))} />
                                    </div>
                                ))}
                            </div>
                        );
                    })}
                    {isAdmin && (
                        <>
                            <span className="render-title render-section">Environment look <i>(shared)</i></span>
                            {LOOK_SLIDERS.map(({ key, label, hint }) => (
                                <div key={key} className="render-knob render-knob--flush" title={hint}>
                                    <span>{label} <b>{look[key].toFixed(2)}</b></span>
                                    <input type="range" {...LOOK_RANGES[key]} value={look[key]}
                                        onChange={(event) => setLook({ [key]: Number(event.target.value) })} />
                                </div>
                            ))}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
