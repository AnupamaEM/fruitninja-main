import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import * as THREE from 'three';
import { Hands } from '@mediapipe/hands';
import { Camera } from '@mediapipe/camera_utils';

type Vector3 = { x: number; y: number; z: number };

type ScoreEntry = {
    score: number;
    timeSeconds: number; // duration in seconds with decimals
};

type FruitVelocity = {
    x: number;
    y: number;
    z: number;
    rotationX: number;
    rotationY: number;
    rotationZ: number;
};

type FruitObject = {
    mesh: THREE.Mesh;
    velocity: FruitVelocity;
    sliced: boolean;
    type: 'fruit';
};

type ParticleObject = {
    mesh: THREE.Mesh;
    velocity: FruitVelocity;
    createTime: number;
    lifetime: number;
};

type BladeTrail = { element: HTMLDivElement; timestamp: number };

type GameState = {
    score: number;
    lives: number;
    isGameActive: boolean;
    fruits: FruitObject[];
    particles: ParticleObject[];
    lastFrameTime: number;
    spawnInterval: number;
    lastSpawnTime: number;
    handLandmarks: any; // MediaPipe hand landmarks or null
    fingerTip: Vector3;
    prevFingerTip: Vector3;
    bladeTrails: BladeTrail[];
    cameraWidth: number;
    cameraHeight: number;
    defaultSpawnInterval: number;
    defaultLives: number;
    tvSpawnRange: number;
    frameCount: number;
    gameStartTime: number;
};

function formatDuration(ms: number): string {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const minStr = String(minutes);
    const secStr = seconds < 10 ? `0${seconds}` : String(seconds);
    return `${minStr}:${secStr}`;
}

function formatSeconds(seconds: number): string {
    if (!isFinite(seconds)) return '0.00seconds';
    return `${seconds.toFixed(2)}seconds`;
}

function formatScore(score: number): string {
    const n = Math.max(0, Math.floor(score));
    return n < 10 ? `0${n}` : String(n);
}

// TV profile: single unified settings for portrait display

export default function Game(): JSX.Element {
    const PORTRAIT_WIDTH = 1080;
    const PORTRAIT_HEIGHT = 1920;
    const containerRef = useRef<HTMLDivElement>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const gameCanvasRef = useRef<HTMLCanvasElement>(null);
    const handCanvasRef = useRef<HTMLCanvasElement>(null);
    const scoreRef = useRef<HTMLSpanElement>(null);
    const livesRef = useRef<HTMLSpanElement>(null);
    const countdownIntervalRef = useRef<number | null>(null);
    const [startVisible, setStartVisible] = useState(true);
    const [gameOverVisible, setGameOverVisible] = useState(false);
    const [finalScore, setFinalScore] = useState(0);
    const [countDisplay, setCountDisplay] = useState<number | null>(null);
    const [finalTimeMs, setFinalTimeMs] = useState(0);
    const [scoreboardVisible, setScoreboardVisible] = useState(false);
    const [displayPlayers, setDisplayPlayers] = useState<ScoreEntry[]>([]);

    const sceneRef = useRef<THREE.Scene | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
    const handsRef = useRef<Hands | null>(null);
    const cameraStreamRef = useRef<Camera | null>(null);
    const animationFrameIdRef = useRef<number | null>(null);
    const startGameRef = useRef<(() => void) | null>(null);
    const processingStartedRef = useRef(false);
    const storedPlayersRef = useRef<ScoreEntry[] | null>(null);
    const scoreboardTimerRef = useRef<number | null>(null);
    const currentRunRef = useRef<ScoreEntry | null>(null);
    function clearScoreboard() {
        try { localStorage.removeItem('fruitninja_scoreboard_players'); } catch {}
        storedPlayersRef.current = [];
        setDisplayPlayers([]);
    }
    

    const fruitGeometries = useMemo<THREE.BufferGeometry[]>(() => {
        return [
            new THREE.SphereGeometry(1.8, 16, 16),
            new THREE.SphereGeometry(1.6, 16, 16),
            new THREE.SphereGeometry(2.0, 16, 16),
            new THREE.SphereGeometry(1.5, 16, 16),
            new THREE.TorusGeometry(1.2, 0.5, 16, 32),
            new THREE.ConeGeometry(1.2, 2.2, 16),
        ];
    }, []);

    const fruitMaterials = useMemo<THREE.Material[]>(() => {
        return [
            new THREE.MeshLambertMaterial({ color: 0xff0000 }),
            new THREE.MeshLambertMaterial({ color: 0xff7f00 }),
            new THREE.MeshLambertMaterial({ color: 0x00cc00 }),
            new THREE.MeshLambertMaterial({ color: 0xffccaa }),
            new THREE.MeshLambertMaterial({ color: 0x9900ff }),
            new THREE.MeshLambertMaterial({ color: 0xff6699 }),
        ];
    }, []);

    const gameStateRef = useRef<GameState>({
        score: 0,
        // increase lives to 15
        lives: 15,
        isGameActive: false,
        fruits: [],
        particles: [],
        lastFrameTime: 0,
        spawnInterval: 1500,
        lastSpawnTime: 0,
        handLandmarks: null,
        fingerTip: { x: 0, y: 0, z: 0 },
        prevFingerTip: { x: 0, y: 0, z: 0 },
        bladeTrails: [],
        cameraWidth: 0,
        cameraHeight: 0,
        defaultSpawnInterval: 1500,
        defaultLives: 15,
        tvSpawnRange: 24,
        frameCount: 0,
        gameStartTime: 0,
    });

    useEffect(() => {
        if (!gameCanvasRef.current) return;

        const scene = new THREE.Scene();
        sceneRef.current = scene;

        const camera = new THREE.PerspectiveCamera(
            75,
            PORTRAIT_WIDTH / PORTRAIT_HEIGHT,
            0.1,
            1000
        );
        camera.position.z = 20;
        cameraRef.current = camera;

        const renderer = new THREE.WebGLRenderer({
            canvas: gameCanvasRef.current,
            alpha: true,
            antialias: false,
        });

        // TV profile: cap pixel ratio for performance while keeping clarity
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        renderer.setPixelRatio(pixelRatio);

        renderer.setSize(PORTRAIT_WIDTH, PORTRAIT_HEIGHT);
        renderer.setClearColor(0x000000, 0.2);
        rendererRef.current = renderer;

        const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
        scene.add(ambientLight);

        const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
        directionalLight.position.set(0, 10, 10);
        scene.add(directionalLight);

		/**
		 * Compute the half extents of the visible area at z=0 for the current camera.
		 * - Uses the perspective camera's FOV and aspect to derive halfHeight and halfWidth.
		 * - Falls back to sensible defaults if the camera has not been created yet.
		 * This is used to constrain spawning/movement so objects stay within portrait bounds.
		 */
		function getViewHalfExtents() {
            const cam = cameraRef.current;
            if (!cam) return { halfWidth: 20, halfHeight: 15 };
            const distance = cam.position.z; // objects are at z=0
            const halfHeight = Math.tan(THREE.MathUtils.degToRad((cam.fov as number) * 0.5)) * distance;
            const halfWidth = halfHeight * cam.aspect;
            return { halfWidth, halfHeight };
        }

		/**
		 * Enforce a 1080x1920 portrait game surface and scale it to fit the window.
		 * - Computes a uniform scale to preserve aspect ratio inside the viewport.
		 * - Centers the container using fixed positioning and translate(-50%, -50%).
		 * - Adjusts only CSS size/transform; canvas internal resolution remains PORTRAIT_*.
		 */
		function applyPortraitLayout() {
            const container = containerRef.current;
            if (!container) return;
            const scale = Math.min(
                window.innerWidth / PORTRAIT_WIDTH,
                window.innerHeight / PORTRAIT_HEIGHT
            );
            container.style.width = `${PORTRAIT_WIDTH}px`;
            container.style.height = `${PORTRAIT_HEIGHT}px`;
            container.style.position = 'fixed';
            container.style.top = '50%';
            container.style.left = '50%';
            container.style.transform = `translate(-50%, -50%) scale(${scale})`;
            container.style.transformOrigin = 'center center';
        }

        function onWindowResize() {
            if (!cameraRef.current || !rendererRef.current || !handCanvasRef.current) return;
            cameraRef.current.aspect = PORTRAIT_WIDTH / PORTRAIT_HEIGHT;
            cameraRef.current.updateProjectionMatrix();
            rendererRef.current.setSize(PORTRAIT_WIDTH, PORTRAIT_HEIGHT);
            handCanvasRef.current.width = PORTRAIT_WIDTH;
            handCanvasRef.current.height = PORTRAIT_HEIGHT;
            applyPortraitLayout();
        }

        window.addEventListener('resize', onWindowResize);

        if (handCanvasRef.current) {
            handCanvasRef.current.width = PORTRAIT_WIDTH;
            handCanvasRef.current.height = PORTRAIT_HEIGHT;
        }

        // initial layout
        applyPortraitLayout();

        let destroyed = false;

        function loadPlayersFromStorage(): ScoreEntry[] {
            try {
                const raw = localStorage.getItem('fruitninja_scoreboard_players');
                if (raw) {
                    const parsed = JSON.parse(raw) as any[];
                    if (Array.isArray(parsed)) {
                        // sanitize
                        const cleaned: ScoreEntry[] = parsed
                            .filter(e => e && typeof e.score === 'number' && typeof e.timeSeconds === 'number')
                            .map(e => ({ score: Math.max(0, Math.floor(e.score)), timeSeconds: Math.max(0, Number(e.timeSeconds)) }));
                        return cleaned;
                    }
                }
            } catch {}
            // No static defaults
            return [];
        }

        function savePlayersToStorage(players: ScoreEntry[]) {
            try {
                localStorage.setItem('fruitninja_scoreboard_players', JSON.stringify(players));
            } catch {}
        }

        function startCountup(seconds: number, onFinish: () => void) {
            // Cancel any previous countdown
            if (countdownIntervalRef.current) {
                clearInterval(countdownIntervalRef.current);
                countdownIntervalRef.current = null;
            }
            let current = seconds;
            setCountDisplay(current);
            countdownIntervalRef.current = window.setInterval(() => {
                if (destroyed) {
                    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
                    countdownIntervalRef.current = null;
                    return;
                }
                if (current <= 1) {
                    setCountDisplay(null);
                    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
                    countdownIntervalRef.current = null;
                    onFinish();
                } else {
                    current -= 1;
                    setCountDisplay(current);
                }
            }, 1000);
        }

        const onHandResults = (results: any) => {
            const state = gameStateRef.current;

            if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
                state.handLandmarks = results.multiHandLandmarks[0] as any;
                state.prevFingerTip = { ...state.fingerTip };
                const indexTip = (state.handLandmarks as any)[8];
                state.fingerTip = {
                    x: 1 - indexTip.x,
                    y: indexTip.y,
                    z: indexTip.z,
                };

				// Clamp normalized hand coordinates to portrait bounds [0,1]
				// - Ensures mirrored x (1 - indexTip.x) and raw y remain within the game area
				// - Protects against tracking noise/outliers so pixel mapping stays on-screen
                state.fingerTip.x = Math.max(0, Math.min(1, state.fingerTip.x));
                state.fingerTip.y = Math.max(0, Math.min(1, state.fingerTip.y));

                const moveThreshold = 0.02;
                const dx = state.fingerTip.x - state.prevFingerTip.x;
                const dy = state.fingerTip.y - state.prevFingerTip.y;
                const distance = Math.sqrt(dx * dx + dy * dy);
                if (distance > moveThreshold && state.isGameActive) {
					// Convert normalized fingertip coords to portrait-space pixels:
					// (px1, py1) = current frame, (px2, py2) = previous frame
					const px1 = state.fingerTip.x * PORTRAIT_WIDTH;
					const py1 = state.fingerTip.y * PORTRAIT_HEIGHT;
					const px2 = state.prevFingerTip.x * PORTRAIT_WIDTH;
					const py2 = state.prevFingerTip.y * PORTRAIT_HEIGHT;
					// Clamp pixel endpoints to screen bounds so the blade trail stays on-screen
					const x1 = Math.max(0, Math.min(PORTRAIT_WIDTH, px1));
					const y1 = Math.max(0, Math.min(PORTRAIT_HEIGHT, py1));
					const x2 = Math.max(0, Math.min(PORTRAIT_WIDTH, px2));
					const y2 = Math.max(0, Math.min(PORTRAIT_HEIGHT, py2));
                    createBladeTrail(x1, y1, x2, y2);
                }
            } else {
                state.handLandmarks = null as any;
            }

            state.frameCount++;
        };

        function createBladeTrail(x1: number, y1: number, x2: number, y2: number) {
            const dx = x2 - x1;
            const dy = y2 - y1;
            const length = Math.sqrt(dx * dx + dy * dy);
            const angle = Math.atan2(dy, dx);

            const trail = document.createElement('div');
            trail.className = 'blade-trail';
            trail.style.width = `${length}px`;
            trail.style.left = `${x1}px`;
            trail.style.top = `${y1}px`;
            trail.style.transform = `rotate(${angle}rad)`;

            const vibrantColors = [
                'rgba(0, 195, 255, 0.8)',
                'rgba(255, 0, 128, 0.8)',
                'rgba(0, 255, 128, 0.8)',
                'rgba(255, 230, 0, 0.8)',
                'rgba(128, 0, 255, 0.8)',
            ];
            const randomColor = vibrantColors[Math.floor(Math.random() * vibrantColors.length)];
            trail.style.backgroundColor = randomColor;
            trail.style.boxShadow = `0 0 10px 2px ${randomColor}`;

            const parent = containerRef.current || document.body;
            parent.appendChild(trail);
            gameStateRef.current.bladeTrails.push({ element: trail, timestamp: Date.now() });
        }

        function updateBladeTrails() {
            const now = Date.now();
            gameStateRef.current.bladeTrails = gameStateRef.current.bladeTrails.filter(trail => {
                const age = now - trail.timestamp;
                const trailDuration = 350;
                if (age > trailDuration) {
                    trail.element.remove();
                    return false;
                } else {
                    trail.element.style.opacity = String(1 - age / trailDuration);
                    return true;
                }
            });
        }

		/**
		 * Spawn a new fruit within the visible portrait bounds and initialize its motion.
		 * - Randomly selects a geometry and matching material for variety.
		 * - Computes the object's radius to keep the full mesh inside the view at spawn time.
		 * - Positions the fruit at a random X and just inside the bottom edge (Y) of the view.
		 * - Assigns an initial upward velocity with slight horizontal drift and rotational spin.
		 * - Adds the mesh to the scene and tracks it in game state for updates/collisions.
		 */
		function spawnFruit() {
            if (!sceneRef.current) return;
            const fruitIndex = Math.floor(Math.random() * fruitGeometries.length);
            const fruit = new THREE.Mesh(
                fruitGeometries[fruitIndex],
                fruitMaterials[fruitIndex] as THREE.Material
            );

			// Constrain spawn within portrait bounds with padding
            const { halfWidth, halfHeight } = getViewHalfExtents();
            const geom = fruit.geometry as THREE.BufferGeometry;
			// Ensure bounding sphere exists so we can derive an approximate mesh radius
            if (!geom.boundingSphere) geom.computeBoundingSphere();
            const radius = geom.boundingSphere?.radius ?? 1.5;
			// Use padding so the entire fruit is visible and not clipped at the edges
            const pad = Math.max(1.5, radius);
            const minX = -halfWidth + pad;
            const maxX = halfWidth - pad;
			// Horizontal spawn range after padding; choose a uniform random X within [minX, maxX]
            fruit.position.x = Math.random() * (maxX - minX) + minX;
            // Spawn just inside the bottom edge
            fruit.position.y = -halfHeight + pad;
            fruit.position.z = 0;

            const velocity: FruitVelocity = {
                x: (Math.random() - 0.5) * 1.5,
                y: 10 + Math.random() * 10,
                z: 0,
                rotationX: Math.random() * 0.08,
                rotationY: Math.random() * 0.08,
                rotationZ: Math.random() * 0.08,
            };

            const fruitObject: FruitObject = {
                mesh: fruit,
                velocity,
                sliced: false,
                type: 'fruit',
            };

            gameStateRef.current.fruits.push(fruitObject);
            sceneRef.current.add(fruit);
        }

		/**
		 * Advance fruit simulation by one frame.
		 * - Applies gravity; integrates translation and rotation from velocity.
		 * - Constrains motion to portrait bounds with damped side/top bounces.
		 * - Treats falling below bottom as a miss: removes fruit, decrements lives, may end game.
		 */
		function updateObjects(deltaTime: number) {
            if (!sceneRef.current) return;
            const state = gameStateRef.current;
            state.fruits = state.fruits.filter(fruit => {
				// Gravity and simple Euler integration for position and rotation
                fruit.velocity.y -= 8.0 * deltaTime;
                fruit.mesh.position.x += fruit.velocity.x * deltaTime;
                fruit.mesh.position.y += fruit.velocity.y * deltaTime;
                fruit.mesh.position.z += fruit.velocity.z * deltaTime;
                fruit.mesh.rotation.x += fruit.velocity.rotationX;
                fruit.mesh.rotation.y += fruit.velocity.rotationY;
                fruit.mesh.rotation.z += fruit.velocity.rotationZ;

				// Boundary checks and bounces
				// Constrain motion within portrait bounds; apply soft bounce on sides
				// halfWidth/halfHeight define the visible extents at z=0; pad keeps full mesh in view
                const { halfWidth, halfHeight } = getViewHalfExtents();
                const geom = fruit.mesh.geometry as THREE.BufferGeometry;
				if (!geom.boundingSphere) geom.computeBoundingSphere(); // compute radius if missing
                const radius = geom.boundingSphere?.radius ?? 1.0;
                const pad = Math.max(1.2, radius);
                const minX = -halfWidth + pad;
                const maxX = halfWidth - pad;
                const minY = -halfHeight + pad;
                const maxY = halfHeight - pad;
                if (fruit.mesh.position.x < minX) {
                    fruit.mesh.position.x = minX;
                    fruit.velocity.x = Math.abs(fruit.velocity.x) * 0.8; // damped bounce
                } else if (fruit.mesh.position.x > maxX) {
                    fruit.mesh.position.x = maxX;
                    fruit.velocity.x = -Math.abs(fruit.velocity.x) * 0.8;
                }

                // Top bounce, bottom = missed
                if (fruit.mesh.position.y > maxY) {
                    fruit.mesh.position.y = maxY;
                    fruit.velocity.y = -Math.abs(fruit.velocity.y) * 0.8;
                }

				// If fruit drops below bottom and wasn't sliced: count as miss and remove
				if (fruit.mesh.position.y < minY) {
                    if (!fruit.sliced) {
                        state.lives--;
                        if (livesRef.current) livesRef.current.textContent = String(state.lives);
                        if (state.lives <= 0) {
                            endGame();
                        }
                    }
                    sceneRef.current!.remove(fruit.mesh);
                    return false;
                }
                return true;
            });
        }

        function updateParticles(deltaTime: number) {
            if (!sceneRef.current) return;
            const now = Date.now();
            gameStateRef.current.particles = gameStateRef.current.particles.filter(particle => {
                particle.velocity.y -= 9.8 * deltaTime;
                particle.mesh.position.x += particle.velocity.x * deltaTime;
                particle.mesh.position.y += particle.velocity.y * deltaTime;
                particle.mesh.position.z += particle.velocity.z * deltaTime;
                particle.mesh.rotation.x += particle.velocity.rotationX;
                particle.mesh.rotation.y += particle.velocity.rotationY;
                particle.mesh.rotation.z += particle.velocity.rotationZ;

                const age = now - particle.createTime;
                if (age > particle.lifetime) {
                    sceneRef.current!.remove(particle.mesh);
                    return false;
                }
                const opacity = 1 - age / particle.lifetime;
                const material = particle.mesh.material as THREE.Material & { opacity?: number; transparent?: boolean };
                if (material.opacity !== undefined) {
                    material.transparent = true;
                    material.opacity = opacity;
                }
                return true;
            });
        }

        function calculateHandSpeed(): number {
            const state = gameStateRef.current;
            return Math.sqrt(
                Math.pow(state.fingerTip.x - state.prevFingerTip.x, 2) +
                Math.pow(state.fingerTip.y - state.prevFingerTip.y, 2)
            );
        }

        function sliceFruit(fruit: FruitObject) {
            const state = gameStateRef.current;
            fruit.sliced = true;
            createFruitExplosion(fruit);
            state.score += 1;
            if (scoreRef.current) scoreRef.current.textContent = String(state.score);
            sceneRef.current!.remove(fruit.mesh);
        }

        function createFruitExplosion(fruit: FruitObject) {
            if (!sceneRef.current) return;
            const fruitColor = (fruit.mesh.material as any).color.getHex();
            const numParticles = 12;
            for (let i = 0; i < numParticles; i++) {
                const size = 0.3 + Math.random() * 0.4;
                const geometry = new THREE.SphereGeometry(size, 8, 8);
                const material = new THREE.MeshLambertMaterial({ color: fruitColor });
                const particle = new THREE.Mesh(geometry, material);
                particle.position.x = fruit.mesh.position.x;
                particle.position.y = fruit.mesh.position.y;
                particle.position.z = fruit.mesh.position.z;

                const speed = 8 + Math.random() * 8;
                const angle = Math.random() * Math.PI * 2;
                const height = -3 + Math.random() * 6;

                const particleObj: ParticleObject = {
                    mesh: particle,
                    velocity: {
                        x: Math.cos(angle) * speed,
                        y: height,
                        z: Math.sin(angle) * speed,
                        rotationX: Math.random() * 0.2,
                        rotationY: Math.random() * 0.2,
                        rotationZ: Math.random() * 0.2,
                    },
                    createTime: Date.now(),
                    lifetime: 800 + Math.random() * 400,
                };

                sceneRef.current.add(particle);
                gameStateRef.current.particles.push(particleObj);
            }
        }

        function checkCollisions() {
            const state = gameStateRef.current;
            if (!state.handLandmarks) return;
            const fingerX = state.fingerTip.x * 40 - 20;
            const fingerY = (0.5 - state.fingerTip.y) * 15;
            state.fruits.forEach(fruit => {
                if (!fruit.sliced) {
                    const dx = fruit.mesh.position.x - fingerX;
                    const dy = fruit.mesh.position.y - fingerY;
                    const distance = Math.sqrt(dx * dx + dy * dy);
                    const moveSpeed = calculateHandSpeed();
                    const MIN_SLICE_SPEED = 0.04;
                    const SLICE_DISTANCE = 5;
                    if (distance < SLICE_DISTANCE && moveSpeed > MIN_SLICE_SPEED) {
                        sliceFruit(fruit);
                    }
                }
            });
        }

        function gameLoop(timestamp: number) {
            const state = gameStateRef.current;
            if (!state.lastFrameTime) {
                state.lastFrameTime = timestamp;
            }
            const deltaTime = (timestamp - state.lastFrameTime) / 1000;
            state.lastFrameTime = timestamp;

            if (state.isGameActive) {
                if (timestamp - state.lastSpawnTime > state.spawnInterval) {
                    spawnFruit();
                    state.lastSpawnTime = timestamp;
                    state.spawnInterval = Math.max(200, state.spawnInterval - 50);
                }
                updateObjects(deltaTime);
                updateParticles(deltaTime);
                checkCollisions();
                updateBladeTrails();
                if (rendererRef.current && sceneRef.current && cameraRef.current) {
                    rendererRef.current.render(sceneRef.current, cameraRef.current);
                }
                state.frameCount++;
                animationFrameIdRef.current = requestAnimationFrame(gameLoop);
            }
        }

        function startGame() {
            const state = gameStateRef.current;
            state.score = 0;
            state.lives = state.defaultLives;
            state.lastSpawnTime = 0;
            state.spawnInterval = state.defaultSpawnInterval;
            state.lastFrameTime = 0;
            state.frameCount = 0;
            state.gameStartTime = Date.now();

            state.fruits.forEach(f => sceneRef.current!.remove(f.mesh));
            state.particles.forEach(p => sceneRef.current!.remove(p.mesh));
            state.fruits = [];
            state.particles = [];
            state.bladeTrails.forEach(t => t.element.remove());
            state.bladeTrails = [];

            if (scoreRef.current) scoreRef.current.textContent = String(state.score);
            if (livesRef.current) livesRef.current.textContent = String(state.lives);
            setFinalTimeMs(0);

            setStartVisible(false);
            setGameOverVisible(false);

            state.isGameActive = true;
            startCamera();
            animationFrameIdRef.current = requestAnimationFrame(gameLoop);
        }

        function endGame() {
            const state = gameStateRef.current;
            state.isGameActive = false;
            const elapsed = Date.now() - (state.gameStartTime || Date.now());
            setFinalScore(state.score);
            setFinalTimeMs(elapsed);
            setGameOverVisible(true);
            stopCamera();

            // Prepare scoreboard display and persistence
            // 1) Load existing players for display (previous results)
            if (!storedPlayersRef.current) {
                storedPlayersRef.current = loadPlayersFromStorage();
            }

            // 2) Persist new rotation: prepend current result as most recent previous
            const youEntry: ScoreEntry = {
                score: state.score,
                timeSeconds: elapsed / 1000,
            };
            currentRunRef.current = youEntry;
            const prev = storedPlayersRef.current || [];
            const nextPlayers: ScoreEntry[] = [youEntry, ...prev];
            storedPlayersRef.current = nextPlayers;
            savePlayersToStorage(nextPlayers);
            setDisplayPlayers(nextPlayers);

            // After a short pause on the congratulations screen, show the scoreboard
            if (scoreboardTimerRef.current) {
                clearTimeout(scoreboardTimerRef.current);
                scoreboardTimerRef.current = null;
            }
            scoreboardTimerRef.current = window.setTimeout(() => {
                setGameOverVisible(false);
                setScoreboardVisible(true);
                // Now show a 5..1 countdown on the scoreboard, then restart
                startCountup(5, () => {
                    setScoreboardVisible(false);
                    startGame();
                });
            }, 2000);
        }

        async function setupHandTracking() {
            if (!handsRef.current) {
                const hands = new Hands({
                    locateFile: (file: string) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
                });
                hands.setOptions({
                    maxNumHands: 1,
                    modelComplexity: 0,
                    minDetectionConfidence: 0.5,
                    minTrackingConfidence: 0.5,
                });
                hands.onResults(onHandResults);
                handsRef.current = hands;
                try {
                    // If available, wait for assets to load so we can log when ready
                    await (hands as any).initialize?.();
                    console.log('MediaPipe Hands model loaded');
                } catch {
                    // Some versions do not expose initialize(); still log readiness
                    console.log('MediaPipe Hands model loaded');
                }
            }
        }

        function startCamera() {
            if (cameraStreamRef.current) return;
            if (!videoRef.current || !handsRef.current) return;
            const video = videoRef.current;
            const hands = handsRef.current;
            const width = 640;
            const height = 360;
            const camera = new Camera(video, {
                onFrame: async () => {
                    if (!processingStartedRef.current) {
                        processingStartedRef.current = true;
                        console.log('Hand processing started');
                    }
                    await hands.send({ image: video });
                },
                width,
                height,
            });
            cameraStreamRef.current = camera;
            camera.start();
        }

        function stopCamera() {
            try { (cameraStreamRef.current as any)?.stop?.(); } catch {}
            cameraStreamRef.current = null;
            const video = videoRef.current as HTMLVideoElement | null;
            if (video && (video as any).srcObject) {
                const stream = (video as any).srcObject as MediaStream;
                try { stream.getTracks().forEach(t => t.stop()); } catch {}
                (video as any).srcObject = null;
            }
            if (video) {
                try { video.pause(); } catch {}
            }
        }

        setupHandTracking().then(() => {
            if (destroyed) return;
            if (handCanvasRef.current) {
                handCanvasRef.current.style.display = 'none';
            }
            if (videoRef.current) {
                videoRef.current.style.display = 'none';
            }
            // Auto start after 5 seconds with 5..1 countdown
            startCountup(5, () => startGame());
        });

        // expose starter
        startGameRef.current = startGame;

        return () => {
            destroyed = true;
            window.removeEventListener('resize', onWindowResize);
            if (animationFrameIdRef.current) cancelAnimationFrame(animationFrameIdRef.current);
            try { handsRef.current?.close(); } catch {}
            stopCamera();
            gameStateRef.current.bladeTrails.forEach(t => t.element.remove());
            gameStateRef.current.bladeTrails = [];
            rendererRef.current?.dispose();
            sceneRef.current = null;
            rendererRef.current = null;
            cameraRef.current = null;
            if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
            if (scoreboardTimerRef.current) clearTimeout(scoreboardTimerRef.current);
        };

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    

    return (
        <div id="game-container" ref={containerRef} style={{ position: 'relative' }}>
            <div id="background" />
            <canvas id="game-canvas" ref={gameCanvasRef} />
            <video id="video" ref={videoRef} playsInline />
            <canvas id="hand-canvas" ref={handCanvasRef} />
            <div id="info-container">
                <div id="score-container">Score: <span id="score" ref={scoreRef}>0</span></div>
                <div id="lives-container">Lives: <span id="lives" ref={livesRef}>15</span></div>
            </div>

            {countDisplay !== null && (
                <div id="countup-overlay">{countDisplay}</div>
            )}

            {startVisible && (
                <div id="start-screen" style={{ display: 'flex' }}>
                    <h1>✋Fruit Ninja🥷</h1>
                    <h2>Please follow the instructions below</h2>
                    <div id="instructions-container">
                        <img src="/inst2.png" alt="Instruction 2" className="instruction-image" />
                    </div>

                    {/* <button id="start-button" onClick={onStart}>Start</button> */}
                </div>
            )}

            {gameOverVisible && (
                <div id="game-over" style={{ display: 'flex' }}>
                    <h1>Congratulations!</h1>
                    <p>Your score: <span id="final-score">{finalScore}</span></p>
                    <p>Time played: <span id="final-time">{formatDuration(finalTimeMs)}</span></p>

                    {/* <button id="restart-button" onClick={onStart}>Restart</button> */}
                    <p>Visit us on <a href="https://www.qsignage.com/" target="_blank" rel="noreferrer">QSignage</a> </p>
                </div>
            )}

            {scoreboardVisible && (
                <div id="scoreboard-screen" style={{ display: 'flex' }}>
                    <h2>Scoreboard</h2>
                    <div id="scoreboard" style={{ marginTop: '12px' }}>
                        {displayPlayers
                            .slice()
                            .sort((a, b) => {
                                const byScore = b.score - a.score; // descending score
                                if (byScore !== 0) return byScore;
                                return a.timeSeconds - b.timeSeconds; // faster time wins tie
                            })
                            .map((p, idx) => {
                                const isYou = p === currentRunRef.current;
                                const label = isYou ? 'You' : `player ${idx + 1}`;
                                const icon = idx === 0 ? '🥇 ' : idx === 1 ? '🥈 ' : idx === 2 ? '🥉 ' : '';
                                return (
                                    <p key={`${idx}-${p.score}-${p.timeSeconds}`}>{`${icon}${label} : ${formatScore(p.score)} - ${formatSeconds(p.timeSeconds)}`}</p>
                                );
                            })}
                    </div>
                    {/* <button id="clear-scores-button" onClick={clearScoreboard}>Clear scores</button> */}
                </div>
            )}
        </div>
    );
}


