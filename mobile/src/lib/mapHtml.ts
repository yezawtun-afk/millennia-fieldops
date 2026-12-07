// Builds the Leaflet page shown inside the map WebView. Kept free of React
// Native imports so it can be rendered and inspected on its own.
//
// Records are handed to the page as JSON; the page posts a message back when a
// pin's "Open record" link is tapped. Labels arrive already translated, because
// the HTML is built once per language rather than re-running t() inside the
// page.
import type { Palette } from "../theme";
import { LEAFLET_CSS, LEAFLET_JS } from "./leafletBundle";
import { MARKER_CLUSTER_CSS, MARKER_CLUSTER_JS } from "./markerClusterBundle";

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  /**
   * Which record type the pin belongs to. The page reads the current colour
   * from a CSS variable, so switching theme only restyles the pin - it does
   * not rebuild the map and lose the zoom.
   */
  tone: "flora" | "soil_water" | "hazard";
  label: string;
  sub: string;
}

export interface UserLocation {
  lat: number;
  lng: number;
  accuracy: number | null;
  /** Degrees clockwise from north, or null when the compass is unavailable. */
  heading: number | null;
}

export interface MapZone {
  id: string;
  lat: number;
  lng: number;
  radius: number;
  color: string;
  name: string;
}

export interface MapLabels {
  openRecord: string;
}

// The village itself, used when there is nothing to plot yet.
const SITE_CENTER = { lat: 2.752615639977973, lng: 101.90646329852517, zoom: 15 };

// Leaflet ships inside the app (lib/leafletBundle.ts) rather than from a CDN:
// a phone on a network that blocks or slows unpkg would otherwise show an
// empty box. Only the map tiles need the internet.

// JSON is safe inside <script> once the characters that could close the tag
// (or break a line in an old parser) are escaped.
function toScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function buildMapHtml(
  points: MapPoint[],
  zones: MapZone[],
  labels: MapLabels,
  colors: Palette,
  dark: boolean
): string {
  const data = {
    points,
    zones,
    center: SITE_CENTER,
    openLabel: labels.openRecord,
  };

  // Every colour the page draws with is a CSS variable, including the pin
  // tones. The app pushes a new palette in with window.setTheme() instead of
  // rebuilding this HTML, which keeps the WebView from reloading (and the map
  // from losing its zoom and its tiles) when the theme changes.
  const palette: Record<string, string> = {
    page: colors.page,
    card: colors.card,
    ink: colors.ink,
    muted: colors.muted,
    primary: colors.primary,
    line: colors.line,
    "on-tint": colors.onTint,
    location: colors.location,
    "location-ink": colors.locationInk,
    "tone-flora": colors.flora,
    "tone-soil_water": colors.water,
    "tone-hazard": colors.hazard,
  };
  const paletteCss = Object.entries(palette)
    .map(([name, value]) => `    --map-${name}: ${value};`)
    .join("\n");
  const themeJson = toScriptJson(palette);

  return `<!doctype html>
<html${dark ? ' class="dark"' : ""}>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<style>${LEAFLET_CSS}</style>
<style>${MARKER_CLUSTER_CSS}</style>
<style>
  /* The palette the app pushes in. Defaults come from the theme at build time;
     window.setTheme() rewrites them in place. */
  :root {
${paletteCss}
  }
  html, body { margin: 0; padding: 0; height: 100%; background: var(--map-page); }
  #map { position: absolute; top: 0; right: 0; bottom: 0; left: 0; background: var(--map-line); }
  .leaflet-container { font-family: -apple-system, "Segoe UI", Roboto, sans-serif; }
  .leaflet-popup-content { margin: 10px 12px; font-size: 13px; line-height: 1.35; color: var(--map-ink); }
  .leaflet-popup-content strong { font-weight: 600; }
  .popup-sub { color: var(--map-muted); margin-top: 2px; }
  .popup-open { display: inline-block; margin-top: 8px; color: var(--map-primary); font-weight: 600; text-decoration: none; }
  .leaflet-control-attribution { font-size: 10px; }
  .leaflet-control-zoom a { width: 34px; height: 34px; line-height: 32px; font-size: 20px; }

  /* Leaflet's own chrome (popup, zoom buttons, attribution) is white by
     default, which is a bright rectangle on a night map. */
  .leaflet-popup-content-wrapper, .leaflet-popup-tip {
    background: var(--map-card);
    color: var(--map-ink);
  }
  .leaflet-bar a, .leaflet-bar a:hover { background: var(--map-card); color: var(--map-ink); border-bottom-color: var(--map-line); }
  .leaflet-control-attribution { background: var(--map-card); color: var(--map-muted); }
  .leaflet-control-attribution a { color: var(--map-primary); }
  html.dark .leaflet-popup-content-wrapper, html.dark .leaflet-popup-tip {
    box-shadow: 0 3px 14px rgba(0, 0, 0, 0.5);
  }
  /* OSM tiles are drawn for daylight. Inverting the hue and darkening keeps the
     roads and labels legible without pulling in a second tile provider. */
  html.dark .leaflet-tile-pane { filter: invert(1) hue-rotate(180deg) brightness(0.82) contrast(0.9); }

  .record-pin { background: transparent; border: 0; }
  .record-pin-dot {
    width: 16px;
    height: 16px;
    box-sizing: border-box;
    border: 2.5px solid var(--map-card);
    border-radius: 50%;
    box-shadow: 0 1px 4px rgba(20, 24, 27, 0.45);
  }
  .record-cluster { background: transparent; border: 0; }
  .record-cluster-inner {
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    border: 2px solid var(--map-card);
    background: var(--map-primary);
    color: var(--map-on-tint);
    font-size: 13px;
    font-weight: 700;
    box-shadow: 0 2px 8px rgba(20, 24, 27, 0.35);
  }
  .user-location { background: transparent; border: 0; }
  .user-dot {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 18px;
    height: 18px;
    margin-left: -9px;
    margin-top: -9px;
    box-sizing: border-box;
    border: 2.5px solid var(--map-ink);
    border-radius: 50%;
    background: var(--map-location);
    box-shadow: 0 0 0 2px var(--map-card), 0 2px 8px rgba(20, 24, 27, 0.4);
  }
  .user-cone {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 46px;
    height: 40px;
    margin-left: -23px;
    margin-top: -40px;
    transform-origin: 50% 100%;
    clip-path: polygon(50% 100%, 100% 0, 0 0);
    background: linear-gradient(to top, var(--map-location), transparent);
    opacity: 0.6;
    filter: drop-shadow(0 0 1px rgba(20, 24, 27, 0.6));
    display: none;
    pointer-events: none;
    will-change: transform;
  }
</style>
</head>
<body>
<div id="map"></div>
<script>${LEAFLET_JS.replace(/<\/script/gi, "<\\/script")}</script>
<script>${MARKER_CLUSTER_JS.replace(/<\/script/gi, "<\\/script")}</script>
<script>
  var DATA = ${toScriptJson(data)};

  // Leaflet draws its circles and accuracy ring in SVG, where a CSS variable
  // cannot stand in for a colour, so those few values live here as well.
  var THEME = ${themeJson};

  // Called by the app when the palette changes. Rewriting the variables keeps
  // the tiles, the zoom and the open popup exactly where they were.
  window.setTheme = function (next, darkFlag) {
    var root = document.documentElement;
    if (next) {
      Object.keys(next).forEach(function (name) {
        root.style.setProperty("--map-" + name, next[name]);
      });
      if (next.location) THEME.location = next.location;
      if (next["location-ink"]) THEME["location-ink"] = next["location-ink"];
    }
    root.classList.toggle("dark", !!darkFlag);
    if (userAccuracy) {
      userAccuracy.setStyle({ color: THEME["location-ink"], fillColor: THEME.location });
    }
  };

  function post(message) {
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
  }

  function openRecord(id) {
    post({ type: "open", id: id });
  }

  // Something threw before the map started. Report the real reason so the app
  // can show it instead of a generic message.
  window.onerror = function (message, source, line, column, error) {
    var detail = (error && error.message) || message || "unknown error";
    post({ type: "error", message: String(detail) });
    return true;
  };

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  var map = L.map("map", { zoomControl: false });
  L.control.zoom({ position: "bottomright" }).addTo(map);

  var streetLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    minZoom: 4,
    attribution: "&copy; OpenStreetMap contributors"
  });

  // Esri World Imagery: keyless, like the dark canvas the website uses.
  // Imagery stops around level 19 in the Malaysian countryside, so Leaflet
  // upscales the last tiles instead of showing empty grey squares.
  var satelliteLayer = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    {
      maxZoom: 19,
      minZoom: 4,
      maxNativeZoom: 19,
      attribution:
        'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community'
    }
  );

  streetLayer.addTo(map);

  // The zone rings are kept so the basemap switch can restyle them: imagery
  // swallows a thin outline, so on satellite they get one step more weight and
  // fill. Declared before setBaseLayer because the app can call it first.
  var zoneLayers = [];

  // The toggle is a native button in the app, so the page is never rebuilt (a
  // rebuild would throw away the zoom and the pan). The app pushes the choice
  // in here; Leaflet swaps the attribution text by itself.
  window.setBaseLayer = function (name) {
    if (name === "satellite") {
      if (map.hasLayer(streetLayer)) map.removeLayer(streetLayer);
      if (!map.hasLayer(satelliteLayer)) satelliteLayer.addTo(map);
    } else {
      if (map.hasLayer(satelliteLayer)) map.removeLayer(satelliteLayer);
      if (!map.hasLayer(streetLayer)) streetLayer.addTo(map);
    }

    var onImagery = name === "satellite";
    zoneLayers.forEach(function (circle) {
      circle.setStyle({
        weight: onImagery ? 2.5 : 1.5,
        opacity: onImagery ? 0.95 : 0.85,
        fillOpacity: onImagery ? 0.18 : 0.1
      });
    });
  };

  var bounds = [];

  DATA.zones.forEach(function (zone) {
    var circle = L.circle([zone.lat, zone.lng], {
      radius: zone.radius,
      color: zone.color,
      weight: 1.5,
      opacity: 0.85,
      fillColor: zone.color,
      fillOpacity: 0.1,
      dashArray: "5 4"
    })
      .bindPopup('<strong>' + escapeHtml(zone.name) + '</strong>')
      .addTo(map);
    zoneLayers.push(circle);
    bounds.push([zone.lat, zone.lng]);
  });

  // Cluster only the record pins. Monitoring zones stay as circles on the map,
  // and a single record always opens its own popup instead of a cluster bubble.
  var recordLayer = typeof L.markerClusterGroup === "function"
    ? L.markerClusterGroup({
        maxClusterRadius: 46,
        showCoverageOnHover: false,
        spiderfyOnMaxZoom: true,
        disableClusteringAtZoom: 18,
        removeOutsideVisibleBounds: true,
        chunkedLoading: true,
        chunkInterval: 200,
        chunkDelay: 50,
        iconCreateFunction: function (cluster) {
          var count = cluster.getChildCount();
          var size = count < 10 ? 34 : count < 100 ? 40 : 46;
          return L.divIcon({
            className: "record-cluster",
            html: '<div class="record-cluster-inner">' + count + '</div>',
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2]
          });
        }
      })
    : L.layerGroup();

  DATA.points.forEach(function (point) {
    var marker = L.marker([point.lat, point.lng], {
      icon: L.divIcon({
        className: "record-pin",
        html: '<div class="record-pin-dot" style="background-color:var(--map-tone-' + point.tone + ')"></div>',
        iconSize: [16, 16],
        iconAnchor: [8, 8]
      }),
      title: point.label
    });

    marker.bindPopup(
      '<strong>' + escapeHtml(point.label) + '</strong>' +
      '<div class="popup-sub">' + escapeHtml(point.sub) + '</div>' +
      // A single-record map passes no label: the link would only reopen the
      // screen it is already on.
      (DATA.openLabel
        ? '<a class="popup-open" href="#" onclick="openRecord(\\'' + escapeHtml(point.id) + '\\');return false;">' +
          escapeHtml(DATA.openLabel) + '</a>'
        : '')
    );
    recordLayer.addLayer(marker);
    bounds.push([point.lat, point.lng]);
  });

  recordLayer.addTo(map);

  var userMarker = null;
  var userAccuracy = null;

  window.setUserLocation = function (lat, lng, heading, accuracy) {
    var point = [lat, lng];

    if (!userMarker) {
      userMarker = L.marker(point, {
        icon: L.divIcon({
          className: "user-location",
          iconSize: [64, 64],
          iconAnchor: [32, 32],
          html: '<div class="user-cone"></div><div class="user-dot"></div>'
        }),
        interactive: false,
        keyboard: false,
        zIndexOffset: 1000
      }).addTo(map);
    } else {
      userMarker.setLatLng(point);
    }

    if (typeof accuracy === "number" && isFinite(accuracy) && accuracy > 0) {
      if (!userAccuracy) {
        userAccuracy = L.circle(point, {
          radius: accuracy,
          color: THEME["location-ink"],
          weight: 1,
          opacity: 0.5,
          fillColor: THEME.location,
          fillOpacity: 0.12,
          interactive: false
        }).addTo(map);
        userAccuracy.bringToBack();
      } else {
        userAccuracy.setLatLng(point);
        userAccuracy.setRadius(accuracy);
      }
    } else if (userAccuracy) {
      map.removeLayer(userAccuracy);
      userAccuracy = null;
    }

    var element = userMarker.getElement();
    var cone = element ? element.querySelector(".user-cone") : null;
    if (cone) {
      if (typeof heading === "number" && isFinite(heading)) {
        cone.style.display = "block";
        cone.style.transform = "rotate(" + heading + "deg)";
      } else {
        cone.style.display = "none";
      }
    }
  };

  window.clearUserLocation = function () {
    if (userMarker) {
      map.removeLayer(userMarker);
      userMarker = null;
    }
    if (userAccuracy) {
      map.removeLayer(userAccuracy);
      userAccuracy = null;
    }
  };

  window.centerOnUser = function () {
    if (!userMarker) return;
    map.setView(userMarker.getLatLng(), Math.max(map.getZoom(), 17), { animate: true });
  };

  if (bounds.length > 0) {
    map.fitBounds(bounds, { padding: [28, 28], maxZoom: 17 });
  } else {
    map.setView([DATA.center.lat, DATA.center.lng], DATA.center.zoom);
  }

  // Tells the app the page is alive so the loading cover can be lifted. Tiles
  // keep arriving afterwards; the cover does not wait for them.
  post({ type: "ready" });
</script>
</body>
</html>`;
}
