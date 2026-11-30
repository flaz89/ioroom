import { useState } from 'react';

/*
* A length in centimeters on the product card (plate height, LED strip length): typed, saved on Enter / blur,
* Esc puts the value back. value / onCommit in METERS; read-only = just the value.
*/
export default function CmField({ label, title, value, onCommit, editable }) {
    const cm = Math.round(value * 1000) / 10;
    const [draft, setDraft] = useState(null);
    const commit = () => {
        const typed = draft == null ? NaN : Number(String(draft).trim().replace(',', '.'));
        if (draft != null && String(draft).trim() !== '' && Number.isFinite(typed)) onCommit(typed / 100);
        setDraft(null);
    };
    return (
        <label className="object-card-size">
            <span>{label}</span>
            {editable ? (
                <span className="object-card-height">
                    <input type="text" inputMode="decimal" aria-label={title ?? `${label}, cm`} value={draft ?? cm}
                        onChange={(event) => setDraft(event.target.value)} onBlur={commit}
                        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setDraft(null); }} />
                    cm
                </span>
            ) : <b>{cm} cm</b>}
        </label>
    );
}
