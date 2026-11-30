import React, { useEffect, useRef, useState } from 'react';

type VolumeSliderProps = {
    value: number;
    isMuted: boolean;
    orientation: 'horizontal' | 'vertical';
    onPreview: (value: number) => void;
    onCommit: (value: number) => void;
    sliderClassName?: string;
    valueClassName?: string;
};

const clampVolume = (value: number): number =>
    Number.isFinite(value) ? Math.min(2, Math.max(0, value)) : 0.7;

const VolumeSlider: React.FC<VolumeSliderProps> = ({
    value,
    isMuted,
    orientation,
    onPreview,
    onCommit,
    sliderClassName,
    valueClassName,
}) => {
    const [previewValue, setPreviewValue] = useState(() => clampVolume(value));
    const previewValueRef = useRef(previewValue);
    const isInteractingRef = useRef(false);

    useEffect(() => {
        if (isInteractingRef.current) return;
        const nextValue = clampVolume(value);
        previewValueRef.current = nextValue;
        setPreviewValue(nextValue);
    }, [value]);

    const updatePreview = (rawValue: string) => {
        const nextValue = clampVolume(Number.parseFloat(rawValue));
        previewValueRef.current = nextValue;
        setPreviewValue(nextValue);
        onPreview(nextValue);
    };

    const commit = () => {
        if (!isInteractingRef.current) return;
        isInteractingRef.current = false;
        onCommit(previewValueRef.current);
    };

    const cancel = () => {
        if (!isInteractingRef.current) return;
        isInteractingRef.current = false;
        const restoredValue = clampVolume(value);
        previewValueRef.current = restoredValue;
        setPreviewValue(restoredValue);
        onPreview(restoredValue);
    };

    const range = (
        <input
            type="range"
            min={0}
            max={2}
            step={0.01}
            value={previewValue}
            aria-label="Volume with Booster"
            onChange={(event) => updatePreview(event.currentTarget.value)}
            onPointerDown={() => { isInteractingRef.current = true; }}
            onPointerUp={commit}
            onPointerCancel={cancel}
            onKeyDown={() => { isInteractingRef.current = true; }}
            onKeyUp={commit}
            onBlur={commit}
            className={sliderClassName}
        />
    );

    if (orientation === 'vertical') {
        return (
            <div className="h-36 flex flex-col items-center justify-between py-1 select-none">
                <span className={valueClassName || 'text-[11px] font-black text-gray-600 dark:text-gray-300'}>
                    {Math.round(previewValue * 100)}%
                </span>
                {previewValue > 1 && (
                    <span className="text-[9px] font-bold px-1 rounded bg-amber-500/20 text-amber-500">
                        BOOST
                    </span>
                )}
                <div className="relative w-8 h-24 flex items-center justify-center my-1">
                    <div
                        className="absolute right-0 w-2 h-[2px] bg-gray-400 dark:bg-gray-500 pointer-events-none rounded-full"
                        style={{ bottom: '50%' }}
                        title="100% Standard Ceiling"
                    />
                    {range}
                </div>
                <span className="text-[9px] font-bold text-gray-400">
                    {isMuted ? 'MUTED' : '0%'}
                </span>
            </div>
        );
    }

    return (
        <div className="relative mb-6 px-1">
            <div className="flex justify-end mb-1">
                <span className={valueClassName || 'text-xl font-black text-primary'}>
                    {Math.round(previewValue * 100)}%
                </span>
            </div>
            <div className="relative">
                <div
                    className="absolute top-1/2 -translate-y-1/2 w-1.5 h-4 bg-white/30 rounded-full pointer-events-none"
                    style={{ left: '50%' }}
                    title="100% Standard Ceiling"
                />
                {range}
            </div>
        </div>
    );
};

export default VolumeSlider;
