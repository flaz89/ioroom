import { withVariantPrice } from '../../models/variants';
import { keyWiringId, plateFits } from '../../models/plate';
import { ledKelvin, ledLength } from '../../models/ledStrip';
import { PROCEDURAL_DEFAULTS } from '../../models/procedural';

export const objectsList = [
  { type: 'box', name: 'Cube', geometryType: 'boxGeometry', defaultScale: [1, 1, 1], color: '#ffffff' },
  { type: 'plane', name: 'Plane', geometryType: 'planeGeometry', defaultScale: [1, 1, 1], color: '#ffffff'},
  { type: 'capsule', name: 'Capsule', geometryType: 'capsuleGeometry', defaultScale: [.34, .34, .34], color: '#ffffff' },
  { type: 'sphere', name: 'Sphere', geometryType: 'sphereGeometry', defaultScale: [.5, .5, .5], color: '#ffffff' },
  { type: 'cylinder', name: 'Cylinder', geometryType: 'cylinderGeometry', defaultScale: [.5, 1, .5], color: '#ffffff' },
  { type: 'circle', name: 'Circle', geometryType: 'circleGeometry', defaultScale: [.5, .5, .5], color: '#ffffff' },
  { type: 'donut', name: 'Donut', geometryType: 'donutGeometry', defaultScale: [.36, .36, .36], color: '#ffffff' },
  { type: 'knot', name: 'Knot', geometryType: 'knotGeometry', defaultScale: [.28, .28, .28], color: '#ffffff' }
];
export const SHAPE_LIFT = 0.5; // basic shapes are centered: their center goes this high above the floor


// every selected object id (multi-selection or the single one)
export const selectedGroup = (state) => state.objects.multi.length > 0 ? state.objects.multi
    : state.objects.selectedId != null ? [state.objects.selectedId] : [];

export const createObjectsSlice = (set, get) => ({
    objects: {
        instances: [],
        selectedId: null,
        multi: [], // multi-selection (Shift+click): every selected id, selectedId = the last one; [] = single
        grabbedId: null, // object currently held by a pointer (mouse drag, grab, pinch); null when free
        deleteArmed: false // true while the VR "open hand -> fist" delete gesture is armed (red outline)
    },

    // DELETE GESTURE ----------------- armed state of the VR delete gesture (see FistDeleteGesture.jsx)
    setDeleteArmed: (armed) => {
        set((state) => ({
            objects: {
                ...state.objects,
                deleteArmed: armed
            }
        }))
    },

    // GRAB -------------------------- tracks which object is being held (blocks world gestures meanwhile)
    setGrabbedObject: (id) => {
        set((state) => ({
            objects: {
                ...state.objects,
                grabbedId: id
            }
        }))
    },


    // ADD --------------------- create object and add to main array tracking all abject in the scene
    // position: room (board-local) coordinates in meters; default = room center, resting on the floor
    addObject: (type, position = [0, .5, 0]) => {
        const object = objectsList.find(item => item.type === type)
        if (!object) { console.warn(`"${type}" type doesen't exist in objects list`); return; };

        const newObject = {
            id: crypto.randomUUID(),
            type: object.type,
            geometryType: object.geometryType,
            color: object.color,
            position,
            rotation: [0, 0, 0],
            scale: object.defaultScale
        }

        set((state) => ({
            objects: {
                ...state.objects,
                instances: [...state.objects.instances, newObject]
            }
        }));
    },

    // ADD FURNITURE ----------------- a catalog model (models/catalog.js) with one of its variants, real size
    // (scale 1, never scaled: plan KTD13); position = board coordinates of the center of its base.
    // The new piece is selected; the variant's price is frozen in the project (models/variants.js).
    addModel: (model, variantId = model.variants[0]?.id, position = [0, 0, 0]) => {
        const newObject = {
            id: crypto.randomUUID(),
            type: 'model',
            modelId: model.id,
            variantId,
            position,
            rotation: [0, 0, 0],
            scale: [1, 1, 1]
        };
        set((state) => ({
            objects: {
                ...state.objects,
                instances: [...state.objects.instances, newObject],
                selectedId: newObject.id,
                multi: []
            },
            priceSnapshots: withVariantPrice(state.priceSnapshots, model, variantId)
        }));
    },

    // ADD BUILT-IN ----------------- procedural piece (models/procedural.js: wall plate, LED strip), selected;
    // position = center of its base
    addBuiltIn: (type, position = [0, 0, 0], yaw = 0) => {
        if (!PROCEDURAL_DEFAULTS[type]) return;
        const newObject = { id: crypto.randomUUID(), type, ...PROCEDURAL_DEFAULTS[type], position, rotation: [0, yaw, 0], scale: [1, 1, 1] };
        set((state) => ({
            objects: { ...state.objects, instances: [...state.objects.instances, newObject], selectedId: newObject.id, multi: [] }
        }));
    },

    // WALL PLATE commands / sockets / finish (product card). Only plates that fit; keys removed leave their lines
    setPlate: (id, changes) => {
        const object = get().objects.instances.find((obj) => obj.id === id);
        if (object?.type !== 'plate') return;
        const next = { ...object, ...changes };
        if (!plateFits(next.commands, next.sockets)) return;
        const gone = Array.from({ length: Math.max(0, object.commands - next.commands) }, (_, i) => keyWiringId(id, next.commands + i));
        if (gone.length > 0) get().forgetWiring(gone);
        set((state) => ({
            objects: { ...state.objects, instances: state.objects.instances.map((obj) => (obj.id === id ? next : obj)) }
        }));
    },

    // LED STRIP length in meters (product card; models/ledStrip.js clamps it)
    setLedLength: (id, length) => {
        const meters = ledLength(length);
        if (meters == null) return;
        set((state) => ({
            objects: {
                ...state.objects,
                instances: state.objects.instances.map((obj) => (obj.id === id && obj.type === 'led' ? { ...obj, length: meters } : obj))
            }
        }));
    },

    // LED STRIP color temperature in kelvin (product card)
    setLedKelvin: (id, value) => {
        const kelvin = ledKelvin(value);
        if (kelvin == null) return;
        set((state) => ({
            objects: {
                ...state.objects,
                instances: state.objects.instances.map((obj) => (obj.id === id && obj.type === 'led' ? { ...obj, kelvin } : obj))
            }
        }));
    },

    // CHANGE VARIANT ----------------- of a furniture piece (product card, ui/object-card/); freezes its price
    setObjectVariant: (id, variantId) => {
        set((state) => {
            const object = state.objects.instances.find((obj) => obj.id === id);
            if (!object) return {};
            const model = state.libraryModels.find((item) => item.id === object.modelId);
            return {
                objects: {
                    ...state.objects,
                    instances: state.objects.instances.map((obj) => obj.id === id ? { ...obj, variantId } : obj)
                },
                priceSnapshots: withVariantPrice(state.priceSnapshots, model, variantId)
            };
        })
    },

    // MIRROR ------------------------ left/right version of a furniture piece (modular sofas). The geometry
    // is mirrored (loadModel.mirroredGeometry), so notes and ruler ends stuck on the piece flip with it
    setObjectMirrored: (id, mirrored) => {
        set((state) => {
            const flip = ([x, y, z]) => [-x, y, z];
            const flipEnd = (end) => (end.objectId === id && end.local ? { ...end, local: flip(end.local) } : end);
            const flipMeasure = (measure) => ({ ...measure, a: flipEnd(measure.a), b: flipEnd(measure.b) });
            return {
                objects: {
                    ...state.objects,
                    instances: state.objects.instances.map((obj) => (obj.id === id ? { ...obj, mirrored } : obj))
                },
                notes: {
                    ...state.notes,
                    items: state.notes.items.map((note) => (note.objectId === id ? { ...note, p: flip(note.p), n: flip(note.n) } : note))
                },
                measures: { ...state.measures, local: state.measures.local.map(flipMeasure), items: state.measures.items.map(flipMeasure) }
            };
        });
    },

    // MOVING PART ------------------- a sliding part of a furniture piece (models/loadModel.js) at rest or moved:
    // instance field `moved` { <part name>: true }, synced and undoable like any object change
    setObjectPart: (id, part, moved) => {
        set((state) => ({
            objects: {
                ...state.objects,
                instances: state.objects.instances.map((obj) => {
                    if (obj.id !== id) return obj;
                    const { [part]: _wasMoved, ...rest } = obj.moved ?? {};
                    return { ...obj, moved: moved ? { ...rest, [part]: true } : rest };
                })
            }
        }));
    },

    // SELECT ----------------------- tracks the selected object
    selectObject: (id) => {
        set((state) => ({
            objects: {
                ...state.objects,
                selectedId: id,
                multi: []
            }
        }))
    },

    // SHIFT+CLICK ------------------ adds the object to the selection, or removes it if already selected
    toggleSelection: (id) => {
        set((state) => {
            const group = selectedGroup(state);
            const next = group.includes(id) ? group.filter((other) => other !== id) : [...group, id];
            return { objects: { ...state.objects, selectedId: next.at(-1) ?? null, multi: next.length > 1 ? next : [] } };
        })
    },

    // DESELECT ----------------------- set to null selectedId property
    deselectObject: () => {
        set((state) => ({
            objects: {
                ...state.objects,
                selectedId: null,
                multi: []
            }
        }))
    },

    // UPDATE ----------------------- update object transform
    updateObject: (id, updates) => {
        set((state) => ({
            objects: {
                ...state.objects,
                instances: state.objects.instances.map((obj) => obj.id === id ? {...obj, ...updates} : obj)
            }
        }))
    },

    // UPDATE MANY ------------------ { [id]: changes } in one store write (group gizmo)
    updateObjects: (updates) => {
        set((state) => ({
            objects: {
                ...state.objects,
                instances: state.objects.instances.map((obj) => updates[obj.id] ? { ...obj, ...updates[obj.id] } : obj)
            }
        }))
    },

    // DUPLICATE -------------------- copies of these objects in the same place (Alt + gizmo drag); notes and
    // wiring stay with the originals
    duplicateObjects: (ids) => {
        set((state) => ({
            objects: {
                ...state.objects,
                instances: [...state.objects.instances, ...state.objects.instances
                    .filter((obj) => ids.includes(obj.id))
                    .map((obj) => ({ ...obj, id: crypto.randomUUID() }))]
            }
        }))
    },

    // REPLACE ALL ------------------------ instances received from the shared room (src/sync/roomSync.js);
    // the local selection is dropped if its object no longer exists
    setInstances: (instances) => {
        set((state) => {
            const selectedExists = instances.some((obj) => obj.id === state.objects.selectedId);
            const multi = state.objects.multi.filter((id) => instances.some((obj) => obj.id === id));
            return {
                objects: {
                    ...state.objects,
                    instances,
                    selectedId: selectedExists ? state.objects.selectedId : multi.at(-1) ?? null,
                    multi: multi.length > 1 ? multi : [],
                    deleteArmed: selectedExists && state.objects.deleteArmed
                }
            };
        })
    },

    // REMOVE --------------------------- delete objects from main array,
    // together with the post-it notes stuck on them (store/slices/notesSlice.js) and their wiring (wiringSlice.js)
    removeObject: (id) => get().removeObjects([id]),
    removeObjects: (ids) => {
        get().forgetWiring(ids);
        set((state) => {
            const multi = state.objects.multi.filter((id) => !ids.includes(id));
            return {
                objects: {
                    ...state.objects,
                    instances: state.objects.instances.filter(obj => !ids.includes(obj.id)),
                    selectedId: ids.includes(state.objects.selectedId) ? multi.at(-1) ?? null : state.objects.selectedId,
                    multi: multi.length > 1 ? multi : [],
                    deleteArmed: false
                },
                notes: {
                    ...state.notes,
                    items: state.notes.items.filter((note) => !ids.includes(note.objectId))
                }
            };
        })
    }

})
