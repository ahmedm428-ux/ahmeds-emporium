const API_URL = "https://vugtpmxoldykqbenrktp.supabase.co/functions/v1/iss-proxy";
const POLL_INTERVAL_MS = 15000;

const globeContainer = document.getElementById("iss-globe");
const autoFollowCheckbox = document.getElementById("auto-follow");
const locateBtn = document.getElementById("locate-btn");
const distDisplay = document.getElementById("iss-dist");

// State variables
let startPos = null;
let targetPos = null;
let currentPos = null;
let realAltitudeKm = 418.5;
let animStartTime = null;
let orbitTrail = [];
let userLocation = null; // Stores { lat, lng } once user grants permission

// 1. Initialize 3D Earth Globe
const world = Globe()(globeContainer)
  .width(globeContainer.clientWidth)
  .height(520)
  .globeImageUrl("https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg")
  .bumpImageUrl("https://unpkg.com/three-globe/example/img/earth-topology.png")
  .backgroundImageUrl("https://unpkg.com/three-globe/example/img/night-sky.png")
  .atmosphereColor("#38bdf8")
  .atmosphereAltitude(0.18)
  // Render both the ISS and the User's Pin on the globe
  .htmlElementsData([])
  .htmlLat(d => d.lat)
  .htmlLng(d => d.lng)
  .htmlAltitude(d => d.alt)
  .htmlElement(d => {
    const el = document.createElement("div");
    el.style.pointerEvents = "none";

    if (d.type === "user") {
      el.innerHTML = `
        <div style="
          display:flex;
          flex-direction:column;
          align-items:center;
          transform:translate(-50%, -100%);
        ">
          <span style="
            background:rgba(14,165,233,0.9);
            color:white;
            font-size:10px;
            font-weight:bold;
            padding:2px 6px;
            border-radius:6px;
            margin-bottom:2px;
            white-space:nowrap;
          ">You</span>
          <div style="
            width:14px;
            height:14px;
            border-radius:50%;
            background:#38bdf8;
            border:2px solid white;
            box-shadow:0 0 14px #38bdf8;
          "></div>
        </div>
      `;
    } else {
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
    }
    return el;
  })
  // Render the ISS orbital path
  .pathsData([])
  .pathPoints(d => d.coords)
  .pathPointLat(p => p[0])
  .pathPointLng(p => p[1])
  .pathPointAlt(p => p[2])
  .pathColor(() => "rgba(245, 158, 11, 0.85)")
  .pathStroke(2.5)
  .pathDashLength(0.03)
  .pathDashGap(0.015)
  .pathDashAnimateTime(8000)
  // Render a glowing blue arc from the User to the ISS
  .arcsData([])
  .arcStartLat(d => d.startLat)
  .arcStartLng(d => d.startLng)
  .arcEndLat(d => d.endLat)
  .arcEndLng(d => d.endLng)
  .arcColor(() => ["rgba(56, 189, 248, 0.85)", "rgba(245, 158, 11, 0.85)"])
  .arcDashLength(0.4)
  .arcDashGap(0.2)
  .arcDashAnimateTime(2000)
  .arcStroke(0.6);

// 2. Smooth camera controls
const controls = world.controls();
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.85;
controls.zoomSpeed = 1.2;
controls.minDistance = 115;
controls.maxDistance = 600;

controls.addEventListener("start", () => {
  if (autoFollowCheckbox.checked) {
    autoFollowCheckbox.checked = false;
  }
});

autoFollowCheckbox.addEventListener("change", () => {
  if (autoFollowCheckbox.checked && currentPos) {
    const currentCamAlt = world.pointOfView().altitude;
    world.pointOfView({ lat: currentPos.lat, lng: currentPos.lng, altitude: currentCamAlt }, 600);
  }
});

window.addEventListener("resize", () => {
  world.width(globeContainer.clientWidth);
});

// 3. Calculate real 3D slant distance (km) from User to ISS using Haversine + Altitude
function calculateDistanceToISS(userLat, userLng, issLat, issLng, issAltKm) {
  const R = 6371; // Earth radius in km
  const toRad = deg => (deg * Math.PI) / 180;

  const dLat = toRad(issLat - userLat);
  const dLon = toRad(issLng - userLng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(userLat)) * Math.cos(toRad(issLat)) * Math.sin(dLon / 2) ** 2;
  const centralAngle = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  // Law of cosines for true 3D distance including orbital altitude
  const rOrbit = R + issAltKm;
  const slantDistance = Math.sqrt(R * R + rOrbit * rOrbit - 2 * R * rOrbit * Math.cos(centralAngle));
  return slantDistance;
}

// 4. Ask user for browser geolocation when clicking "📍 My Distance"
locateBtn.addEventListener("click", () => {
  if (!navigator.geolocation) {
    distDisplay.textContent = "Not supported";
    return;
  }

  locateBtn.textContent = "Locating...";
  navigator.geolocation.getCurrentPosition(
    (position) => {
      userLocation = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        alt: 0.01,
        type: "user"
      };
      locateBtn.textContent = "📍 Location Set";
      locateBtn.classList.replace("bg-sky-600", "bg-emerald-600");
      updateGlobeMarkersAndDistance();
    },
    (error) => {
      console.warn("Geolocation denied or unavailable:", error);
      locateBtn.textContent = "📍 Permission Denied";
      distDisplay.textContent = "Blocked";
    }
  );
});

function updateGlobeMarkersAndDistance() {
  const elements = [];
  if (currentPos) elements.push({ ...currentPos, type: "iss" });
  if (userLocation) elements.push(userLocation);
  world.htmlElementsData(elements);

  if (userLocation && currentPos) {
    const km = calculateDistanceToISS(
      userLocation.lat,
      userLocation.lng,
      currentPos.lat,
      currentPos.lng,
      realAltitudeKm
    );
    distDisplay.textContent = `${Math.round(km).toLocaleString()} km`;

    // Draw live arc between User and ISS
    world.arcsData([
      {
        startLat: userLocation.lat,
        startLng: userLocation.lng,
        endLat: currentPos.lat,
        endLng: currentPos.lng,
      }
    ]);
  }
}

function scaleAltitude(km) {
  return (km / 6371) * 1.6;
}

// 5. Smooth 60fps animation loop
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
    updateGlobeMarkersAndDistance();

    if (autoFollowCheckbox.checked) {
      const currentCamAlt = world.pointOfView().altitude;
      world.pointOfView({ lat, lng, altitude: currentCamAlt }, 0);
    }
  }

  requestAnimationFrame(animateOrbit);
}

requestAnimationFrame(animateOrbit);

// 6. Fetch live ISS telemetry from Supabase Edge Function
async function fetchISSData() {
  try {
    const res = await fetch(API_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    const newLat = data.latitude;
    const newLng = data.longitude;
    realAltitudeKm = data.altitude;
    const visualAlt = scaleAltitude(realAltitudeKm);
    const nextPoint = { lat: newLat, lng: newLng, alt: visualAlt };

    document.getElementById("iss-lat").textContent = `${newLat.toFixed(4)}°`;
    document.getElementById("iss-lon").textContent = `${newLng.toFixed(4)}°`;
    document.getElementById("iss-vel").textContent = `${Math.round(data.velocity).toLocaleString()} km/h`;
    document.getElementById("iss-alt").textContent = `${realAltitudeKm.toFixed(1)} km`;
    document.getElementById("iss-vis").textContent = data.visibility;
    document.getElementById("status-text").textContent = `● Live (Updated ${new Date().toLocaleTimeString()})`;

    if (!targetPos) {
      startPos = nextPoint;
      targetPos = nextPoint;
      currentPos = nextPoint;
      updateGlobeMarkersAndDistance();
      world.pointOfView({ lat: newLat, lng: newLng, altitude: 2.1 }, 1000);
    } else {
      startPos = currentPos || targetPos;
      targetPos = nextPoint;
    }
    animStartTime = performance.now();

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