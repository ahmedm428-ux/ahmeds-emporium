const API_URL = "https://api.wheretheiss.at/v1/satellites/25544";
const POLL_INTERVAL_MS = 15000; // Fetch new API data every 15 seconds

// 1. Initialize dark-mode world map
const map = L.map("iss-map", { worldCopyJump: true }).setView([20, 0], 2);

L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
  attribution: "&copy; OpenStreetMap &copy; CARTO",
  maxZoom: 18
}).addTo(map);

// 2. Create glowing ISS marker & orbital trail line
const issIcon = L.divIcon({
  html: '<div class="iss-pulse">🛰️</div>',
  className: "",
  iconSize: [36, 36],
  iconAnchor: [18, 18]
});

const marker = L.marker([0, 0], { icon: issIcon }).addTo(map);
const orbitTrail = L.polyline([], {
  color: "#f59e0b",
  weight: 2.5,
  opacity: 0.75,
  dashArray: "6, 6"
}).addTo(map);

// Animation state variables
let startCoords = null;
let targetCoords = null;
let animStartTime = null;
let trailPoints = [];

// 3. Smoothly glide the marker 60fps from startCoords -> targetCoords
function animateMarker(timestamp) {
  if (startCoords && targetCoords && animStartTime !== null) {
    const elapsed = timestamp - animStartTime;
    const progress = Math.min(elapsed / POLL_INTERVAL_MS, 1);

    // Prevent weird horizontal line jump if ISS crosses the International Date Line (-180 / +180)
    const crossedDateLine = Math.abs(targetCoords[1] - startCoords[1]) > 180;

    let currentLat, currentLon;
    if (crossedDateLine) {
      currentLat = targetCoords[0];
      currentLon = targetCoords[1];
    } else {
      currentLat = startCoords[0] + (targetCoords[0] - startCoords[0]) * progress;
      currentLon = startCoords[1] + (targetCoords[1] - startCoords[1]) * progress;
    }

    const livePos = [currentLat, currentLon];
    marker.setLatLng(livePos);

    // Keep map centered smoothly if "Auto-Follow ISS" is checked
    if (document.getElementById("auto-follow").checked) {
      map.panTo(livePos, { animate: false });
    }
  }

  requestAnimationFrame(animateMarker);
}

// Start the 60fps animation loop
requestAnimationFrame(animateMarker);

// 4. Fetch real-time location & telemetry from wheretheiss.at
async function fetchISSData() {
  try {
    const res = await fetch(API_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    const newLat = data.latitude;
    const newLon = data.longitude;
    const newCoords = [newLat, newLon];

    // Update telemetry cards
    document.getElementById("iss-lat").textContent = `${newLat.toFixed(4)}°`;
    document.getElementById("iss-lon").textContent = `${newLon.toFixed(4)}°`;
    document.getElementById("iss-vel").textContent = `${Math.round(data.velocity).toLocaleString()} km/h`;
    document.getElementById("iss-alt").textContent = `${data.altitude.toFixed(1)} km`;
    document.getElementById("iss-vis").textContent = data.visibility;
    document.getElementById("status-text").textContent = `● Live (Updated ${new Date().toLocaleTimeString()})`;

    // Set up smooth glide from current marker spot to new API spot
    if (!targetCoords) {
      startCoords = newCoords;
      targetCoords = newCoords;
      marker.setLatLng(newCoords);
      map.setView(newCoords, 3);
    } else {
      const currentMarkerPos = marker.getLatLng();
      startCoords = [currentMarkerPos.lat, currentMarkerPos.lng];
      targetCoords = newCoords;
    }
    animStartTime = performance.now();

    // Add point to orbital trail (break segment if crossing Date Line)
    if (trailPoints.length > 0 && Math.abs(newLon - trailPoints[trailPoints.length - 1][1]) > 180) {
      trailPoints = [newCoords];
    } else {
      trailPoints.push(newCoords);
      if (trailPoints.length > 100) trailPoints.shift(); // Keep last 100 points
    }
    orbitTrail.setLatLngs(trailPoints);

  } catch (err) {
    console.error("ISS API Error:", err);
    document.getElementById("status-text").textContent = "● Reconnecting...";
  }
}

// Run immediately on load, then poll every 15 seconds
fetchISSData();
setInterval(fetchISSData, POLL_INTERVAL_MS);