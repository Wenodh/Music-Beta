import React, { memo, useEffect, useRef, useState } from 'react';

type VolumeSliderProps = {
    value: number;
    isMuted: boolean;
    boostAvailable?: boolean;
    orientation: 'horizontal' | 'vertical';
    onPreview: (value: number) => void;
    onCommit: (value: number) => void;
    sliderClassName?: string;
};

const clampVolume = (value: number): number =>
    Number.isFinite(value) ? Math.min(2, Math.max(0, value)) : 0.7;

const VolumeSlider: React.FC<VolumeSliderProps> = ({
    value,
    isMuted,
    boostAvailable = true,
    orientation,
    onPreview,
    onCommit,
    sliderClassName,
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

    const onPreviewRef = useRef(onPreview);
    const committedValueRef = useRef(clampVolume(value));

    // Keep cleanup pointed at the latest committed value and callback without
    // making the unmount cleanup run on ordinary prop changes (e.g. mute).
    useEffect(() => {
        onPreviewRef.current = onPreview;
        committedValueRef.current = clampVolume(value);
    }, [onPreview, value]);

    // If the control disappears mid-drag, restore the last committed output.
    useEffect(() => () => {
        if (isInteractingRef.current) {
            isInteractingRef.current = false;
            onPreviewRef.current(committedValueRef.current);
        }
    }, []);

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

    const accentClass = previewValue > 1
        ? (orientation === 'vertical' ? 'accent-amber-500' : 'accent-amber-400')
        : 'accent-primary';
    const dynamicValueClassName = orientation === 'vertical'
        ? `text-[11px] font-black ${previewValue > 1 ? 'text-amber-500' : 'text-gray-600 dark:text-gray-300'}`
        : `text-xl font-black ${previewValue > 1 ? 'text-amber-400' : 'text-primary'}`;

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
            onLostPointerCapture={commit}
            onKeyDown={() => { isInteractingRef.current = true; }}
            onKeyUp={commit}
            onBlur={commit}
            className={`${sliderClassName || ''} ${accentClass}`}
        />
    );

    if (orientation === 'vertical') {
        return (
            <div className="h-36 flex flex-col items-center justify-between py-1 select-none">
                <span className={dynamicValueClassName}>
                    {Math.round(previewValue * 100)}%
                </span>
                {previewValue > 1 && (
                    <span className={`text-[9px] font-bold px-1 rounded ${
                        boostAvailable
                            ? 'bg-amber-500/20 text-amber-500'
                            : 'bg-red-500/20 text-red-400'
                    }`}>
                        {boostAvailable ? 'BOOST' : '100%'}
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
                <span className={dynamicValueClassName}>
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

export default memo(VolumeSlider);
