import { ViewportTextureNode } from 'three/webgpu';

/*
* FIX (three r186): ViewportTextureNode (the screen copy behind transmission: our physical glass, Openings3D.jsx)
* keeps one full-screen FramebufferTexture PER RENDER TARGET it is drawn into, in a WeakMap cache, and never
* disposes it when that render target goes away. Its nodes are module singletons inside three, so every
* rebuild of our effects chain (PostEffects.jsx: new pass render targets on every render setting change) left
* one more full-screen texture on the GPU (~80 MB each on a Retina screen at 2x).
*
* RECYCLED, NOT DISPOSED (14/12): when its render target is disposed the screen copy goes to a free list, and the
* next NEW render target takes it instead of a fresh clone. Disposing it (the first version of this fix) left
* the glass bind group pointing to a destroyed GPU texture: three does not rebuild that bind group when the node
* switches to another texture object, so after any rebuild of the chain with glass in view every frame logged
* "Destroyed texture ... used in a submit" (and before the fix the glass sampled a stale copy). Reusing the SAME
* texture object keeps that bind group valid and fed with the current frame.
* RenderTarget.setSize() also fires 'dispose': the copy goes to the list and the same target takes it back.
* Patched once, on import, for every instance. ponytail: one spare full-screen texture can stay on the list
* when no pass is rebuilt (e.g. after leaving the desktop view); remove the patch when three handles it itself.
*/
const freeByCache = new WeakMap(); // cache -> screen copies whose render target was disposed

const original = ViewportTextureNode.prototype.getTextureForReference;
if (!original.isPatchedForDispose) {
    const patched = function (reference = null) {
        const cache = this.referenceNode ? this.referenceNode._cacheTextures : this._cacheTextures;
        const isNew = reference !== null && !cache.has(reference);
        const free = freeByCache.get(cache);
        if (isNew && free?.length) cache.set(reference, free.pop()); // recycle: original() returns it
        const texture = original.call(this, reference);
        // a render target (not the canvas): its screen copy goes back to the free list with it
        if (isNew && reference.isRenderTarget && typeof reference.addEventListener === 'function') {
            const onDispose = () => {
                reference.removeEventListener('dispose', onDispose);
                if (cache.get(reference) !== texture) return;
                cache.delete(reference);
                if (!freeByCache.has(cache)) freeByCache.set(cache, []);
                freeByCache.get(cache).push(texture);
            };
            reference.addEventListener('dispose', onDispose);
        }
        return texture;
    };
    patched.isPatchedForDispose = true;
    ViewportTextureNode.prototype.getTextureForReference = patched;
}
