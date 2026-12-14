import React, { useState, useMemo, useRef, Suspense, useEffect } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera, Stars, Html, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { Song } from '../../types/music';
import SongPreviewCard from './SongPreviewCard';
import { useAppSelector } from '../../hooks/redux';
import { AnimatePresence } from 'framer-motion';

// Shared marker geometry avoids allocating hundreds of identical GPU buffers.
const songMarkerGeometry = new THREE.CircleGeometry(0.5, 24);
const songPulseGeometry = new THREE.CircleGeometry(0.55, 24);

interface SongPointProps {
    song: Song;
    position: [number, number, number];
    onSelect: (song: Song, worldPosition: [number, number, number]) => void;
    isSelected: boolean;
    isTrending?: boolean;
    accentColor: string;
    reducedMotion: boolean;
}

const SongPoint: React.FC<SongPointProps> = ({ song, position, onSelect, isSelected, isTrending, accentColor, reducedMotion }) => {
    const groupRef = useRef<THREE.Group>(null);
    const pulseRef = useRef<THREE.Mesh>(null);
    const [hovered, setHovered] = useState(false);
    const [isNear, setIsNear] = useState(isSelected);
    const { camera } = useThree();
    const worldPositionRef = useMemo(() => new THREE.Vector3(), []);
    const targetScaleRef = useMemo(() => new THREE.Vector3(), []);

    const worldPos = useMemo(() => new THREE.Vector3(...position), [position]);

    // Calculate rotation to face outwards from center
    const rotation = useMemo(() => {
        const lookAtMatrix = new THREE.Matrix4();
        lookAtMatrix.lookAt(worldPos, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0));
        const euler = new THREE.Euler().setFromRotationMatrix(lookAtMatrix);
        return [euler.x, euler.y, euler.z] as [number, number, number];
    }, [worldPos]);

    const tempVec = useMemo(() => new THREE.Vector3(), []);

    useFrame((state) => {
        const t = state.clock.getElapsedTime();
        if (groupRef.current) {
            // LOD distance check - More generous for better discovery
            groupRef.current.getWorldPosition(tempVec);
            const dist = camera.position.distanceTo(tempVec);
            // On mobile camera is at 22, front songs are at ~17. On desktop camera is at 15, front songs are at ~10.
            // Setting threshold to 21 ensures the front hemisphere on mobile shows images.
            const near = dist < 21 || isSelected || hovered;
            if (near !== isNear) setIsNear(near);

            const targetScale = isSelected ? 1.3 + (reducedMotion ? 0 : Math.sin(t * 3) * 0.05) : hovered ? 1.2 : 1;
            targetScaleRef.setScalar(targetScale);
            groupRef.current.scale.lerp(targetScaleRef, 0.1);
        }

        if (pulseRef.current && (isSelected || isTrending)) {
            const s = isSelected || reducedMotion ? 1 : 0.8 + Math.sin(t * 2) * 0.2;
            pulseRef.current.scale.set(s, s, s);
            if (pulseRef.current.material instanceof THREE.MeshBasicMaterial) {
                pulseRef.current.material.opacity = isSelected ? 0.6 : reducedMotion ? 0.2 : 0.2 + Math.sin(t * 2) * 0.1;
            }
        }
    });

    const handleSelect = (event: any) => {
        event.stopPropagation();
        if (!groupRef.current) return;
        groupRef.current.getWorldPosition(worldPositionRef);
        onSelect(song, [worldPositionRef.x, worldPositionRef.y, worldPositionRef.z]);
    };

    const songImage = useMemo(() => {
        if (Array.isArray(song.image)) {
            return song.image[song.image.length - 1]?.url || song.image[0]?.url;
        }
        return song.image;
    }, [song.image]);

    return (
        <group ref={groupRef} position={position} rotation={rotation}>
            {isNear && songImage ? (
                <Suspense fallback={
                    <mesh
                        geometry={songMarkerGeometry}
                        dispose={null}
                        onPointerOver={() => setHovered(true)}
                        onPointerOut={() => setHovered(false)}
                        onClick={handleSelect}
                    >
                        <meshBasicMaterial color="#222" transparent opacity={0.5} />
                    </mesh>
                }>
                    <SongImageMesh
                        url={songImage}
                        onPointerOver={() => setHovered(true)}
                        onPointerOut={() => setHovered(false)}
                        onClick={handleSelect}
                    />
                </Suspense>
            ) : (
                <mesh
                    geometry={songMarkerGeometry}
                    dispose={null}
                    onPointerOver={() => setHovered(true)}
                    onPointerOut={() => setHovered(false)}
                    onClick={handleSelect}
                >
                    <meshBasicMaterial
                        color={isTrending ? accentColor : "#444"}
                        transparent
                        opacity={0.6}
                    />
                </mesh>
            )}

            {(isSelected || isTrending) && (
                <mesh ref={pulseRef} geometry={songPulseGeometry} dispose={null} position={[0, 0, -0.01]}>
                    <meshBasicMaterial
                        color={accentColor}
                        transparent
                        opacity={0.3}
                    />
                </mesh>
            )}

            {(isSelected || hovered) && (
                <Html distanceFactor={10}>
                    <div className="pointer-events-none select-none">
                        <div className="bg-black/60 backdrop-blur-md px-2 py-1 rounded border border-white/20 -translate-y-8 -translate-x-1/2 whitespace-nowrap">
                            <p className="text-white text-[8px] font-bold">{song.name || song.title}</p>
                        </div>
                    </div>
                </Html>
            )}
        </group>
    );
};

const SongImageMesh: React.FC<{
    url: string,
    onPointerOver: () => void,
    onPointerOut: () => void,
    onClick: (e: any) => void
}> = ({ url, onPointerOver, onPointerOut, onClick }) => {
    const texture = useTexture(url);
    const { gl } = useThree();

    useEffect(() => {
        if (texture) {
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.anisotropy = Math.min(4, gl.capabilities.getMaxAnisotropy());
            texture.generateMipmaps = true;
            texture.minFilter = THREE.LinearMipmapLinearFilter;
        }
    }, [texture, gl]);

    return (
        <mesh
            geometry={songMarkerGeometry}
            dispose={null}
            onPointerOver={onPointerOver}
            onPointerOut={onPointerOut}
            onClick={onClick}
        >
            <meshBasicMaterial map={texture} side={THREE.DoubleSide} transparent />
        </mesh>
    );
};

const Globe: React.FC<{ songs: Song[], selectedSongId: string | null, onSelect: (song: Song, position: [number, number, number]) => void }> = ({ songs, selectedSongId, onSelect }) => {
    const groupRef = useRef<THREE.Group>(null);
    const { theme } = useAppSelector(state => state.ui);
    const { viewport } = useThree();
    const [reducedMotion, setReducedMotion] = useState(false);
    useEffect(() => {
        const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
        const updatePreference = () => setReducedMotion(mediaQuery.matches);
        updatePreference();
        mediaQuery.addEventListener('change', updatePreference);
        return () => mediaQuery.removeEventListener('change', updatePreference);
    }, []);
    const markerLimit = viewport.width < 5 ? 120 : 220;
    const visibleSongs = useMemo(() => songs.slice(0, markerLimit), [songs, markerLimit]);

    useFrame((_, delta) => {
        if (groupRef.current && !selectedSongId && !reducedMotion) {
            groupRef.current.rotation.y += delta * 0.06;
        }
    });

    const songPositions = useMemo(() => {
        return visibleSongs.map((song, i) => {
            // Fibonacci Sphere algorithm for even distribution
            const phi = Math.acos(1 - 2 * (i + 0.5) / visibleSongs.length);
            const theta = Math.PI * (1 + Math.sqrt(5)) * (i + 0.5);

            const radius = 5;
            const x = radius * Math.sin(phi) * Math.cos(theta);
            const y = radius * Math.sin(phi) * Math.sin(theta);
            const z = radius * Math.cos(phi);

            return { song, position: [x, y, z] as [number, number, number] };
        });
    }, [visibleSongs]);

    const handleAccessibleSelect = (song: Song, position: [number, number, number]) => {
        const worldPosition = new THREE.Vector3(...position);
        if (groupRef.current) groupRef.current.localToWorld(worldPosition);
        onSelect(song, [worldPosition.x, worldPosition.y, worldPosition.z]);
    };

    return (
        <>
        <group ref={groupRef}>
            {/* The Globe itself */}
            <mesh>
                <sphereGeometry args={[4.9, 64, 64]} />
                <meshStandardMaterial
                    color="#0a0a0a"
                    roughness={0.7}
                    metalness={0.2}
                    transparent
                    opacity={0.9}
                />
            </mesh>

            {/* Subtle Wireframe for volume */}
            <mesh>
                <sphereGeometry args={[4.91, 32, 32]} />
                <meshStandardMaterial
                    color={theme.accentColor}
                    wireframe
                    transparent
                    opacity={0.05}
                />
            </mesh>

            {/* Atmosphere/Glow */}
            <mesh>
                <sphereGeometry args={[5.2, 64, 64]} />
                <meshStandardMaterial
                    color={theme.accentColor}
                    transparent
                    opacity={0.15}
                    side={THREE.BackSide}
                />
            </mesh>

            {/* Song Points */}
            {songPositions.map(({ song, position }, index) => (
                <SongPoint
                    key={song.id}
                    song={song}
                    position={position}
                    onSelect={onSelect}
                    isSelected={selectedSongId === song.id}
                    isTrending={(song as any).globeType === 'trending' || (song as any).globeType === 'recent'}
                    accentColor={theme.accentColor}
                    reducedMotion={reducedMotion}
                />
            ))}
        </group>
        <Html fullscreen>
            <div className="sr-only focus-within:not-sr-only pointer-events-none">
                <div role="group" aria-label="Keyboard-accessible song markers" className="pointer-events-auto absolute bottom-24 left-3 z-30 flex max-h-32 max-w-[92vw] flex-wrap gap-1 overflow-y-auto rounded-xl border border-white/10 bg-black/90 p-2 text-white shadow-xl">
                    {songPositions.slice(0, 24).map(({ song, position }) => (
                        <button
                            key={song.id}
                            type="button"
                            onClick={() => handleAccessibleSelect(song, position)}
                            className="rounded-lg bg-white/10 px-2 py-1 text-left text-[11px] hover:bg-white/20 focus:outline-none focus:ring-2 focus:ring-primary"
                        >
                            {song.name || song.title || 'Untitled song'} — {song.primaryArtists || 'Unknown artist'}
                        </button>
                    ))}
                </div>
            </div>
        </Html>
        </>
    );
};

const ResponsiveCamera = () => {
    const { viewport, camera } = useThree();
    const isMobile = viewport.width < 5;

    useEffect(() => {
        if (camera instanceof THREE.PerspectiveCamera) {
            camera.position.z = isMobile ? 22 : 15;
            camera.updateProjectionMatrix();
        }
    }, [isMobile, camera]);

    return null;
};

const CameraController: React.FC<{ targetPosition: [number, number, number] | null }> = ({ targetPosition }) => {
    const { camera, controls, viewport } = useThree() as any;
    const isMoving = useRef(false);
    const isMobile = viewport.width < 5;
    const defaultZ = isMobile ? 22 : 15;
    const targetVec = useMemo(() => new THREE.Vector3(), []);
    const cameraTarget = useMemo(() => new THREE.Vector3(), []);
    const targetCenter = useMemo(() => new THREE.Vector3(0, 0, 0), []);
    const defaultCameraPosition = useMemo(() => new THREE.Vector3(), []);

    useEffect(() => {
        isMoving.current = true;
        // Stop moving after a while to let user take control
        const timer = setTimeout(() => {
            isMoving.current = false;
        }, 1000);
        return () => clearTimeout(timer);
    }, [targetPosition]);

    useFrame(() => {
        if (!controls) return;

        if (targetPosition && isMoving.current) {
            const [x, y, z] = targetPosition;
            targetVec.set(x, y, z);

            // Reuse vectors in the render loop to avoid per-frame allocations.
            cameraTarget.copy(targetVec).normalize().multiplyScalar(10);

            camera.position.lerp(cameraTarget, 0.1);
            controls.target.lerp(targetVec, 0.1);
            controls.update();
        } else if (!targetPosition && isMoving.current) {
            // Smoothly return to center and default zoom if no selection
            defaultCameraPosition.set(0, 0, defaultZ);
            controls.target.lerp(targetCenter, 0.1);
            camera.position.lerp(defaultCameraPosition, 0.1);
            controls.update();
        }
    });

    return null;
};

const GlobeScene: React.FC<{ songs: Song[] }> = ({ songs }) => {
    const [selectedSong, setSelectedSong] = useState<Song | null>(null);
    const [targetPos, setTargetPos] = useState<[number, number, number] | null>(null);

    const handleSelect = (song: Song, position: [number, number, number]) => {
        setSelectedSong(song);
        setTargetPos(position);
    };

    const handleClose = () => {
        setSelectedSong(null);
        setTargetPos(null);
    };

    return (
        <div className="w-full h-full relative">
            <Canvas dpr={[1, 1.25]} performance={{ min: 0.6 }}>
                <ResponsiveCamera />
                <PerspectiveCamera makeDefault position={[0, 0, 15]} fov={45} />
                <OrbitControls
                    enablePan={false}
                    minDistance={8}
                    maxDistance={30}
                    autoRotate={false}
                    dampingFactor={0.05}
                    enableDamping={true}
                    rotateSpeed={0.5}
                    makeDefault
                />

                <CameraController targetPosition={targetPos} />

                <ambientLight intensity={0.5} />
                <pointLight position={[10, 10, 10]} intensity={1} />
                <pointLight position={[-10, -10, -10]} color="#4facfe" intensity={0.5} />

                <Stars radius={100} depth={50} count={1600} factor={3} saturation={0} fade speed={0.6} />

                <Suspense fallback={null}>
                    <Globe
                        songs={songs}
                        selectedSongId={selectedSong?.id || null}
                        onSelect={handleSelect}
                    />
                </Suspense>
            </Canvas>

            <AnimatePresence>
                {selectedSong && (
                    <SongPreviewCard
                        song={selectedSong}
                        onClose={handleClose}
                    />
                )}
            </AnimatePresence>
        </div>
    );
};

export default GlobeScene;
