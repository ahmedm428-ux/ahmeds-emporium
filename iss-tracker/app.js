const API_URL = "https://vugtpmxoldykqbenrktp.supabase.co/functions/v1/iss-proxy";
const POLL_INTERVAL_MS = 15000; // Fetch new API data every 15 seconds

const globeContainer = document.getElementById("iss-globe");
const autoFollowCheckbox = document.getElementById("auto-follow");

// 1. Initialize 3D Earth Globe
const world = Globe()(globeContainer)
  .width(globeContainer.clientWidth)
  .height(520)
  .globeImageUrl("https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg")
  .bumpImageUrl("https://unpkg.com/three-globe/example/img/earth-topology.png")
  .backgroundImageUrl("https://unpkg.com/three-globe/example/img/night-sky.png")
  .atmosphereColor("#38bdf8")
  .atmosphereAltitude(0.18)
  // Configure the floating 3D ISS marker
  .htmlElementsData([])
  .htmlLat(d => d.lat)
  .htmlLng(d => d.lng)
  .htmlAltitude(d => d.alt)
  .htmlElement(() => {
    const el = document.createElement("div");
    el.style.pointerEvents = "none"; // Prevents icon from blocking mouse drag
    el.innerHTML = `
      <div style="
        display:flex;
        align-items:center;
        justify-content:center;
        width:36px;
        height:36px;
        border-radius:50%;
        background:rgba(245,158,11,0.3);
        box-shadow:0 0 20px rgba(245,158,11,0.95);
        font-size:20px;
        transform:translate(-50%, -50%);
      ">🛰️</div>
    `;
    return el;
  })
  // Configure the 3D orbital trail circling the Earth
  .pathsData([])
  .pathPoints(d => d.coords)
  .pathPointLat(p => p[0])
  .pathPointLng(p => p[1])
  .pathPointAlt(p => p[2])
  .pathColor(() => "rgba(245, 158, 11, 0.85)")
  .pathStroke(2.5)
  .pathDashLength(0.03)
  .pathDashGap(0.015)
  .pathDashAnimateTime(8000);

// 2. Tune Three.js OrbitControls for smooth rotation & zooming
const controls = world.controls();
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.85;
controls.zoomSpeed = 1.2;
controls.minDistance = 115; // Allows zooming close to the surface & ISS
controls.maxDistance = 600;

// Automatically unlock Auto-Follow when the user manually drags or touches the globe
controls.addEventListener("start", () => {
  if (autoFollowCheckbox.checked) {
    autoFollowCheckbox.checked = false;
  }
});

// Re-center immediately when the user turns Auto-Follow back on
autoFollowCheckbox.addEventListener("change", () => {
  if (autoFollowCheckbox.checked && currentPos) {
    const currentCamAlt = world.pointOfView().altitude;
    world.pointOfView({ lat: currentPos.lat, lng: currentPos.lng, altitude: currentCamAlt }, 600);
  }
});

// Resize globe cleanly if window changes size
window.addEventListener("resize", () => {
  world.width(globeContainer.clientWidth);
});

// Animation & orbit state
let startPos = null;
let targetPos = null;
let currentPos = null;
let animStartTime = null;
let orbitTrail = [];

function scaleAltitude(km) {
  return (km / 6371) * 1.6;
}

// 3. Smooth 60fps animation loop around the 3D globe
function animateOrbit(timestamp) {
  if (startPos && targetPos && animStartTime !== null) {
    const elapsed = timestamp - animStartTime;
    const progress = Math.min(elapsed / POLL_INTERVAL_MS, 1);

    const crossedDateLine = Math.abs(targetPos.lng - startPos.lng) > 180;

    let lat, lng, alt;
    if (crossedDateLine) {
      lat = targetPos.lat;
      lng = targetPos.lng;
      alt = targetPos.alt;
    } else {
      lat = startPos.lat + (targetPos.lat - startPos.lat) * progress;
      lng = startPos.lng + (targetPos.lng - startPos.lng) * progress;
      alt = startPos.alt + (targetPos.alt - startPos.alt) * progress;
    }

    currentPos = { lat, lng, alt };
    world.htmlElementsData([currentPos]);

    // Follow lat/lng without resetting your custom zoom altitude
    if (autoFollowCheckbox.checked) {
      const currentCamAlt = world.pointOfView().altitude;
      world.pointOfView({ lat, lng, altitude: currentCamAlt }, 0);
    }
  }

  requestAnimationFrame(animateOrbit);
}

requestAnimationFrame(animateOrbit);

// 4. Fetch live ISS telemetry from wheretheiss.at
async function fetchISSData() {
  try {
    const res = await fetch(API_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    const newLat = data.latitude;
    const newLng = data.longitude;
    const visualAlt = scaleAltitude(data.altitude);
    const nextPoint = { lat: newLat, lng: newLng, alt: visualAlt };

    // Update telemetry cards
    document.getElementById("iss-lat").textContent = `${newLat.toFixed(4)}°`;
    document.getElementById("iss-lon").textContent = `${newLng.toFixed(4)}°`;
    document.getElementById("iss-vel").textContent = `${Math.round(data.velocity).toLocaleString()} km/h`;
    document.getElementById("iss-alt").textContent = `${data.altitude.toFixed(1)} km`;
    document.getElementById("iss-vis").textContent = data.visibility;
    document.getElementById("status-text").textContent = `● Live (Updated ${new Date().toLocaleTimeString()})`;

    if (!targetPos) {
      startPos = nextPoint;
      targetPos = nextPoint;
      currentPos = nextPoint;
      world.htmlElementsData([currentPos]);
      world.pointOfView({ lat: newLat, lng: newLng, altitude: 2.1 }, 1000);
    } else {
      startPos = currentPos || targetPos;
      targetPos = nextPoint;
    }
    animStartTime = performance.now();

    // Append point to 3D orbital ring around Earth
    if (orbitTrail.length > 0 && Math.abs(newLng - orbitTrail[orbitTrail.length - 1][1]) > 180) {
      orbitTrail = [[newLat, newLng, visualAlt]];
    } else {
      orbitTrail.push([newLat, newLng, visualAlt]);
      if (orbitTrail.length > 150) orbitTrail.shift();
    }
    world.pathsData([{ coords: orbitTrail }]);

  } catch (err) {
    console.error("ISS API Error:", err);
    document.getElementById("status-text").textContent = "● Reconnecting...";
  }
}

fetchISSData();
setInterval(fetchISSData, POLL_INTERVAL_MS);