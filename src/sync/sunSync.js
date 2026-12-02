import { useStore } from '../store/appStore';
import { bindFieldMap } from './fieldMapSync';
import { findCity, nowIn } from '../components/scene/sun/sun';

/*
* Sun settings shared by everyone in the room (store `sun`, see store/slices/sunSlice.js): the environment
* keeps its location, orientation, day and time. Called by connectRoom (roomSync.js); returns the unbind function.
*
* Model: a Y.Map "sun" with one key per field (cityId, northDeg, day, minutes): see fieldMapSync.js.
* LANDING: the first values from the room keep its city and north, but day and time are always the city's
* current ones (decision of Flavio 1/12: the sun on arrival matches the real date and time). Not written
* back to the room, so it does not reset the time chosen by who is already there; later edits sync as usual.
* Remote day/time changes also flash the sun arc, so everyone sees the sun move.
* ACCESS: only the owner changes location and north (UI rule in SunPanel.jsx).
* ponytail: enforced by the UI only; the server accepts any field from anyone. Validate on the server
* (per-field write rules) when guests are not trusted.
*/
export function bindSun(doc, provider) {
    // The room's saved values arrive as remote changes BEFORE the provider's 'synced' event: all of them
    // count as landing, until the first sync (listener added after bindFieldMap's, so its pull is included)
    let landed = false;
    const onSynced = (synced) => { if (synced) landed = true; };
    const unbind = bindFieldMap(doc, provider, {
        name: 'sun',
        read: (state) => state.sun,
        write: (patch) => {
            if (!landed) patch = { ...patch, ...nowIn(findCity(patch.cityId ?? useStore.getState().sun.cityId).timeZone) };
            useStore.getState().setSun(patch);
        },
        onRemote: (keysChanged) => {
            if (landed && (keysChanged.has('day') || keysChanged.has('minutes'))) useStore.getState().showSunArc();
        }
    });
    provider?.on('synced', onSynced);
    if (!provider || provider.synced) landed = true;
    return () => {
        provider?.off('synced', onSynced);
        unbind();
    };
}
