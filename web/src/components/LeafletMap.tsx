"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import L from "leaflet";
import { MarkerClusterGroup } from "leaflet.markercluster";
import { LocateFixed, Loader2, Map as MapIcon, Satellite } from "lucide-react";
import { Circle, CircleMarker, MapContainer, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { ZoneDrawTool } from "./ZoneDrawTool";
import { ZonePopupActions } from "./ZonePopupActions";
import { useI18n } from "@/i18n";
import { useUserLocation } from "@/hooks/useUserLocation";
import { useResolvedTheme } from "@/hooks/useResolvedTheme";
import { FlyToUser, UserLocationLayer } from "./UserLocationLayer";
import type { HazardSeverity, RecordStatus, RecordType } from "@/lib/types";

/**
 * The fields the site map's filter panel reads. Leaflet never touches them, so
 * they stay out of the pin itself and the other maps do not have to supply them.
 */
export interface MapMarkerFilter {
  type: RecordType;
  status: RecordStatus;
  severity: HazardSeverity | null;
  zoneId: string | null;
  /** Stage of the work loop, only present on an approved record. */
  completion?: "open" | "verify" | "done";
  /** ISO timestamp of the observation, compared against the date range. */
  observedDate: string;
  /** Lower-cased title, species, hazard/reading type and notes. */
  search: string;
}

export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  color: string;
  label: string;
  sub?: string;
  href?: string;
  /** Draws a slow halo around the dot: open critical hazards on the overview. */
  pulse?: boolean;
  /** Read by the site map's filters; the map itself ignores it. */
  filter?: MapMarkerFilter;
}

export interface MapZone {
  id: string;
  lat: number;
  lng: number;
  radius: number;
  color: string;
  name: string;
  /** How many field records point at this zone. A zone with records cannot be deleted. */
  records: number;
}

// Millennia Village: the map opens on the site itself, not on whatever happens
// to be the average of the pins, so one far-away GPS reading cannot drag it off.
export const SITE_CENTER: [number, number] = [2.752615639977973, 101.90646329852517];
const SITE_ZOOM = 16;

// Basemaps. All three are keyless so the bundle carries no token: OpenStreetMap
// for the light street map, Esri's dark canvas for the dark theme, and Esri
// World Imagery when the reader asks for satellite. The imagery has no dark
// variant and no street names, which is exactly why street stays the default.
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const DARK_ATTRIBUTION =
  'Tiles &copy; <a href="https://www.esri.com/">Esri</a> &mdash; Esri, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const IMAGERY_ATTRIBUTION =
  'Tiles &copy; <a href="https://www.esri.com/">Esri</a> &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community';

const STREET_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const DARK_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}";
const SATELLITE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

// Imagery stops around level 19 in rural Malaysia; letting Leaflet upscale the
// last tiles is better than showing empty grey squares past the limit.
const SATELLITE_MAX_NATIVE_ZOOM = 19;

type BaseLayer = "street" | "satellite";

const BASEMAP_KEY = "millennia.basemap";

// The overview map frames the monitoring zones rather than a fixed point: the
// site has grown eastwards, so the old centre clipped the newest zones.
//
// The page refreshes itself every ten seconds, so the zones array is new on
// every render even when the data is identical. Framing again each time would
// throw away wherever the reader had panned to - and pull the map back after
// the locate button centred on them - so the bounds are only applied when they
// actually change.
function zonesKey(zones: MapZone[]) {
  return zones.map((zone) => `${zone.id}:${zone.lat}:${zone.lng}:${zone.radius}`).join("|");
}

function FitZones({ zones }: { zones: MapZone[] }) {
  const map = useMap();
  const fittedRef = useRef("");

  useEffect(() => {
    if (zones.length === 0) return;
    const key = zonesKey(zones);
    if (key === fittedRef.current) return;
    fittedRef.current = key;

    const bounds = L.latLngBounds([]);
    for (const zone of zones) {
      const latDelta = zone.radius / 111_320;
      const lngDelta = zone.radius / (111_320 * Math.cos((zone.lat * Math.PI) / 180));
      bounds.extend([zone.lat - latDelta, zone.lng - lngDelta]);
      bounds.extend([zone.lat + latDelta, zone.lng + lngDelta]);
    }
    // Read the card's final size before framing: the map mounts inside a card.
    map.invalidateSize();
    map.fitBounds(bounds, { padding: [28, 28], maxZoom: SITE_ZOOM });
  }, [map, zones]);

  return null;
}

// The record page plots a single submission, which can sit well outside the
// site centre. With no zones to frame, follow the pins instead.
function FitMarkers({ markers }: { markers: MapMarker[] }) {
  const map = useMap();
  const fittedRef = useRef("");

  useEffect(() => {
    // Filtering every record out should not strand the reader over empty
    // ground: once the view has followed pins, clearing them goes home.
    const key = markers.length
      ? markers.map((marker) => `${marker.id}:${marker.lat}:${marker.lng}`).join("|")
      : "empty";
    if (key === fittedRef.current) return;
    const hadPoints = fittedRef.current !== "" && fittedRef.current !== "empty";
    fittedRef.current = key;

    map.invalidateSize();
    if (markers.length === 0) {
      if (hadPoints) map.setView(SITE_CENTER, SITE_ZOOM);
      return;
    }

    const bounds = L.latLngBounds(
      markers.map((marker) => [marker.lat, marker.lng] as [number, number])
    );
    map.fitBounds(bounds, { padding: [28, 28], maxZoom: 17 });
  }, [map, markers]);

  return null;
}

// Leaflet's popup takes markup, not React nodes, so every value that comes from
// a record has to be escaped before it goes in.
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// The site map gathers its record pins the way the phone does: one dot per
// record, collected into a green bubble that carries the count until the reader
// zooms in far enough to separate them. Zones, popups and the draw tool stay in
// React; only the record layer is owned by Leaflet's cluster plugin.
function ClusteredMarkers({ markers }: { markers: MapMarker[] }) {
  const map = useMap();
  const { t } = useI18n();

  // Every ten-second refresh hands over a fresh array with the same contents,
  // so the effect below is keyed on a signature rather than on the array.
  const key = markers
    .map((marker) =>
      [
        marker.id,
        marker.lat,
        marker.lng,
        marker.color,
        marker.label,
        marker.sub ?? "",
        marker.href ?? "",
      ].join("~")
    )
    .join("|");

  useEffect(() => {
    const group = new MarkerClusterGroup({
      maxClusterRadius: 46,
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true,
      disableClusteringAtZoom: 18,
      removeOutsideVisibleBounds: true,
      chunkedLoading: true,
      chunkInterval: 200,
      chunkDelay: 50,
      clusterLabel: (cluster) => t("{count} records", { count: cluster.getChildCount() }),
      iconCreateFunction: (cluster) => {
        const count = cluster.getChildCount();
        const size = count < 10 ? 34 : count < 100 ? 40 : 46;
        return L.divIcon({
          className: "record-cluster",
          html: `<div class="record-cluster-inner">${count}</div>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        });
      },
    });

    const layers = markers.map((marker) => {
      const pin = L.marker([marker.lat, marker.lng], {
        icon: L.divIcon({
          className: "record-pin",
          html: `<div class="record-pin-dot" style="background-color:${escapeHtml(marker.color)}"></div>`,
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        }),
        title: marker.label,
        riseOnHover: true,
      });
      pin.bindPopup(
        `<strong>${escapeHtml(marker.label)}</strong>` +
          (marker.sub ? `<div class="record-popup-sub">${escapeHtml(marker.sub)}</div>` : "") +
          (marker.href
            ? `<a class="record-popup-open" href="${escapeHtml(marker.href)}">${escapeHtml(
                t("Open record")
              )}</a>`
            : "")
      );
      return pin;
    });

    group.addLayers(layers);
    // leaflet.markercluster 2.0's types drop the Leaflet layer members it
    // inherits at runtime (addTo, remove), so the group is widened back before
    // it goes on the map.
    const clusterLayer = group as unknown as L.LayerGroup;
    clusterLayer.addTo(map);
    return () => {
      map.removeLayer(clusterLayer);
    };
    // `key` stands in for `markers`: the array is new on every refresh but the
    // signature only moves when the drawn pins actually change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key, t]);

  return null;
}


export function LeafletMap({
  markers,
  zones,
  height,
  canManageZones = false,
  scrollWheelZoom = true,
  zoom = SITE_ZOOM,
  fitZones = false,
  clusterRecords = false,
  fitMarkers = false,
}: {
  markers: MapMarker[];
  zones: MapZone[];
  height: number | string;
  canManageZones?: boolean;
  /** The overview map is deliberately quiet: no page-scroll hijacking. */
  scrollWheelZoom?: boolean;
  /** The overview map is wider, so it sits one step further out. */
  zoom?: number;
  /** The overview map frames all zones; the full map page keeps its fixed view. */
  fitZones?: boolean;
  /** The site map groups record pins into count bubbles, like the phone. */
  clusterRecords?: boolean;
  /** The site map opens framed on every plotted point instead of the centre. */
  fitMarkers?: boolean;
}) {
  // The zone tool's own little state. It lives here because the preview circle
  // is drawn on the map, next to the real zones.
  const { t } = useI18n();
  const [drawing, setDrawing] = useState(false);
  const [centre, setCentre] = useState<{ lat: number; lng: number } | null>(null);
  const [radius, setRadius] = useState(150);
  const [colour, setColour] = useState("#1f6b4a");

  // The visitor's own position. It lives here rather than in MapView so every
  // map on the site - overview, full map, single record - behaves the same.
  const { location, state: locationState, start: startLocation } = useUserLocation();
  // Leaflet takes literal colours and a tile URL, so the basemap follows the
  // theme here rather than through a CSS variable.
  const theme = useResolvedTheme();
  const [centerRequest, setCenterRequest] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  // The reader's basemap choice, restored after mount so the server-rendered
  // markup and the first client render agree.
  const [baseLayer, setBaseLayer] = useState<BaseLayer>("street");
  // A press that had to ask permission still centres once the first fix lands.
  const pendingCenterRef = useRef(false);

  useEffect(() => {
    if (!location || !pendingCenterRef.current) return;
    pendingCenterRef.current = false;
    setCenterRequest((current) => current + 1);
  }, [location]);

  // Say why nothing happened, then get out of the way.
  useEffect(() => {
    if (locationState !== "denied" && locationState !== "unavailable") return;
    setNote(
      locationState === "denied"
        ? t("Location permission is off. Allow it in your browser, then try again.")
        : t("Location unavailable")
    );
    const timer = window.setTimeout(() => setNote(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [locationState, t]);

  // Restore the saved basemap once, on the client, then keep the two in step.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(BASEMAP_KEY);
      if (saved === "street" || saved === "satellite") setBaseLayer(saved);
    } catch {
      // Storage can be blocked; street stays for this visit.
    }
  }, []);

  function chooseBaseLayer(next: BaseLayer) {
    setBaseLayer(next);
    try {
      window.localStorage.setItem(BASEMAP_KEY, next);
    } catch {
      // Not remembered, still works for this visit.
    }
  }

  function handleLocate() {
    if (locationState === "requesting") return;
    // Resuming after a hidden tab needs the watcher back, not just a re-centre.
    if (locationState !== "tracking") startLocation();
    if (location) setCenterRequest((current) => current + 1);
    else pendingCenterRef.current = true;
  }

  function endDrawing() {
    setDrawing(false);
    setCentre(null);
  }

  return (
    <div className="relative overflow-hidden" style={{ height }}>
      <MapContainer
        center={SITE_CENTER}
        zoom={zoom}
        style={{ height: "100%", width: "100%" }}
        scrollWheelZoom={scrollWheelZoom}
      >
        {/* Street follows the theme: OpenStreetMap when light, Esri's dark
            canvas when dark (it stops at level 16 and Leaflet scales the last
            tiles beyond that). Satellite is one picture for both themes,
            because Esri publishes no dark imagery. */}
        <TileLayer
          key={`${theme}-${baseLayer}`}
          attribution={
            baseLayer === "satellite"
              ? IMAGERY_ATTRIBUTION
              : theme === "dark"
                ? DARK_ATTRIBUTION
                : OSM_ATTRIBUTION
          }
          url={
            baseLayer === "satellite"
              ? SATELLITE_URL
              : theme === "dark"
                ? DARK_URL
                : STREET_URL
          }
          maxNativeZoom={
            baseLayer === "satellite" ? SATELLITE_MAX_NATIVE_ZOOM : theme === "dark" ? 16 : undefined
          }
        />

        {fitZones ? (
          <FitZones zones={zones} />
        ) : fitMarkers ? (
          <FitMarkers markers={markers} />
        ) : zones.length === 0 && markers.length > 0 ? (
          <FitMarkers markers={markers} />
        ) : null}

        <UserLocationLayer location={location} />
        <FlyToUser location={location} request={centerRequest} />

        {zones.map((z) => (
          <Circle
            key={z.id}
            center={[z.lat, z.lng]}
            radius={z.radius}
            // Imagery swallows a thin outline: over forest and quarry rock the
            // ring needs one more step of weight and fill to stay readable.
            pathOptions={{
              color: z.color,
              fillColor: z.color,
              fillOpacity: baseLayer === "satellite" ? 0.18 : 0.12,
              weight: baseLayer === "satellite" ? 2.5 : 2,
            }}
          >
            <Popup>
              <strong>{z.name}</strong>
              <div className="text-[12px] text-muted">{z.radius} m</div>
              {canManageZones ? <ZonePopupActions zoneId={z.id} records={z.records} /> : null}
            </Popup>
          </Circle>
        ))}

        {clusterRecords ? (
          <ClusteredMarkers markers={markers} />
        ) : (
          markers.map((m) => (
            <Fragment key={m.id}>
              {m.pulse ? (
                <CircleMarker
                  center={[m.lat, m.lng]}
                  radius={18}
                  pathOptions={{
                    color: m.color,
                    weight: 0,
                    fillColor: m.color,
                    fillOpacity: 0.14,
                    className: "marker-halo",
                  }}
                  interactive={false}
                />
              ) : null}
              <CircleMarker
                center={[m.lat, m.lng]}
                radius={m.pulse ? 9 : 8}
                pathOptions={{
                  color: "#ffffff",
                  weight: 3,
                  fillColor: m.color,
                  fillOpacity: 0.9,
                  className: m.pulse ? "marker-pulse" : undefined,
                }}
              >
                <Popup>
                  <strong>{m.label}</strong>
                  {m.sub ? <div>{m.sub}</div> : null}
                  {m.href ? (
                    <a href={m.href} style={{ color: "var(--color-accent)" }}>
                      {t("Open record")}
                    </a>
                  ) : null}
                </Popup>
              </CircleMarker>
            </Fragment>
          ))
        )}

        {drawing ? <PlacementClicks onPlace={setCentre} /> : null}

        {drawing && centre ? (
          <>
            <Circle
              center={[centre.lat, centre.lng]}
              radius={radius}
              pathOptions={{
                color: colour,
                weight: 2,
                dashArray: "6 6",
                fillColor: colour,
                fillOpacity: 0.12,
              }}
            />
            <CircleMarker
              center={[centre.lat, centre.lng]}
              radius={5}
              pathOptions={{ color: "#ffffff", weight: 2, fillColor: colour, fillOpacity: 1 }}
            />
          </>
        ) : null}
      </MapContainer>

      {/* Bottom-left, clear of the attribution bar and of the row of buttons on
          the right. It only appears when the browser said no or could not say
          where we are; the message fades on its own. */}
      {note ? (
        <p
          role="status"
          className="absolute bottom-8 left-3 z-[900] max-w-[240px] rounded-card border border-line bg-sheet px-2.5 py-2 text-[12px] leading-snug text-ink shadow-lg"
        >
          {note}
        </p>
      ) : null}

      {/* Top-right, opposite Leaflet's zoom control. Street is the default so
          the map still reads like a map; satellite is one tap away when the
          question is about terrain, water or a rock face. On the map page the
          "Add a zone" button owns this corner, so the toggle drops below it. */}
      <div
        role="group"
        aria-label={t("Map style")}
        className={`absolute right-3 z-[900] flex divide-x divide-line overflow-hidden rounded-full border border-control bg-sheet shadow-sm ${
          canManageZones ? "top-14" : "top-3"
        }`}
      >
        <button
          type="button"
          onClick={() => chooseBaseLayer("street")}
          aria-pressed={baseLayer === "street"}
          aria-label={t("Street")}
          title={t("Street")}
          className={`flex h-8 items-center gap-1.5 px-2.5 text-[11px] font-medium transition-colors ${
            baseLayer === "street" ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"
          }`}
        >
          <MapIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
          <span>{t("Street")}</span>
        </button>
        <button
          type="button"
          onClick={() => chooseBaseLayer("satellite")}
          aria-pressed={baseLayer === "satellite"}
          aria-label={t("Satellite")}
          title={t("Satellite")}
          className={`flex h-8 items-center gap-1.5 px-2.5 text-[11px] font-medium transition-colors ${
            baseLayer === "satellite" ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"
          }`}
        >
          <Satellite className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
          <span>{t("Satellite")}</span>
        </button>
      </div>

      <button
        type="button"
        onClick={handleLocate}
        disabled={locationState === "requesting"}
        aria-label={t("Show my location")}
        title={t("Show my location")}
        className="absolute bottom-8 right-3 z-[900] flex h-9 w-9 items-center justify-center rounded-full border border-control bg-sheet text-ink shadow-sm transition-colors hover:border-accent hover:text-accent disabled:cursor-progress"
      >
        {locationState === "requesting" ? (
          <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <LocateFixed
            className={locationState === "tracking" ? "h-4 w-4 text-accent" : "h-4 w-4"}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        )}
      </button>

      {canManageZones ? (
        <ZoneDrawTool
          drawing={drawing}
          centre={centre}
          radius={radius}
          colour={colour}
          onStart={() => {
            setDrawing(true);
            setCentre(null);
          }}
          onCancel={endDrawing}
          onRadiusChange={setRadius}
          onColourChange={setColour}
          onSaved={endDrawing}
        />
      ) : null}
    </div>
  );
}

// While the tool is open, a click anywhere on the map places the centre. The
// class on the container turns the cursor into a crosshair and lets clicks pass
// through the record markers, which would otherwise open a popup instead.
function PlacementClicks({
  onPlace,
}: {
  onPlace: (point: { lat: number; lng: number }) => void;
}) {
  const map = useMapEvents({
    click(event) {
      onPlace({ lat: event.latlng.lat, lng: event.latlng.lng });
    },
  });

  useEffect(() => {
    const container = map.getContainer();
    container.classList.add("zone-draw");
    return () => container.classList.remove("zone-draw");
  }, [map]);

  return null;
}
