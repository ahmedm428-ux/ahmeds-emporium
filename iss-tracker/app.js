const API_URL = "https://api.wheretheiss.at/v1/satellites/25544";
const POLL_INTERVAL_MS = 15000; // Fetch new API data every 15 seconds

const globeContainer = document.getElementById("iss-globe");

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

// Convert real altitude (~420 km) to 3D globe scale (Earth radius = 6371 km)
function scaleAltitude(km) {
  return (km / 6371) * 1.6; // Visually distinct orbit height above Earth
}

// 2. Smooth 60fps animation loop around the 3D globe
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

    // Smoothly rotate camera to follow the ISS around the globe
    if (document.getElementById("auto-follow").checked) {
      world.pointOfView({ lat, lng, altitude: 2.1 }, 0);
    }
  }

  requestAnimationFrame(animateOrbit);
}

requestAnimationFrame(animateOrbit);

// 3. Fetch live ISS telemetry from wheretheiss.at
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

    // Set smooth glide path from current spot to new spot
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

// Start polling immediately and every 15 seconds
fetchISSData();
setInterval(fetchISSData, POLL_INTERVAL_MS);