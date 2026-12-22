/**
 * Minimal ambient declarations for the slice of the Google Maps JS API we use
 * (map + draggable marker + geocoder + places autocomplete). Kept
 * in-repo so we don't have to pull the full @types/google.maps package for a
 * few classes.
 */
declare namespace google.maps {
  class LatLng {
    constructor(lat: number, lng: number);
    lat(): number;
    lng(): number;
  }
  interface LatLngLiteral {
    lat: number;
    lng: number;
  }
  interface MapMouseEvent {
    latLng: LatLng | null;
  }
  interface MapsEventListener {
    remove(): void;
  }
  /** Where a control sits on the map. Only the corners we actually ask for. */
  enum ControlPosition {
    RIGHT_TOP,
  }
  interface ZoomControlOptions {
    position?: ControlPosition;
  }
  /** Per-edge inset for `fitBounds`, in pixels. */
  interface Padding {
    top?: number;
    right?: number;
    bottom?: number;
    left?: number;
  }
  interface MapOptions {
    center?: LatLngLiteral | LatLng;
    zoom?: number;
    disableDefaultUI?: boolean;
    zoomControl?: boolean;
    zoomControlOptions?: ZoomControlOptions;
    clickableIcons?: boolean;
    gestureHandling?: string;
    keyboardShortcuts?: boolean;
    minZoom?: number;
    maxZoom?: number;
    /** `strictBounds`: nothing outside the box is ever on screen, at any zoom. */
    restriction?: { latLngBounds: LatLngBoundsLiteral; strictBounds?: boolean };
    mapTypeControl?: boolean;
    streetViewControl?: boolean;
    fullscreenControl?: boolean;
  }
  interface MarkerOptions {
    map?: Map;
    position?: LatLngLiteral | LatLng;
    draggable?: boolean;
    title?: string;
    icon?: SymbolIcon;
  }
  interface SymbolIcon {
    path?: SymbolPath | string;
    scale?: number;
    fillColor?: string;
    fillOpacity?: number;
    strokeColor?: string;
    strokeWeight?: number;
  }
  enum SymbolPath {
    CIRCLE = 0,
  }
  class Marker {
    constructor(opts?: MarkerOptions);
    setPosition(pos: LatLngLiteral | LatLng): void;
    getPosition(): LatLng | null | undefined;
    setMap(map: Map | null): void;
    addListener(event: string, handler: (e: MapMouseEvent) => void): MapsEventListener;
  }
  interface PolylineOptions {
    map?: Map;
    path?: (LatLngLiteral | LatLng)[];
    strokeColor?: string;
    strokeOpacity?: number;
    strokeWeight?: number;
    geodesic?: boolean;
  }
  class Polyline {
    constructor(opts?: PolylineOptions);
    setPath(path: (LatLngLiteral | LatLng)[]): void;
  }
  interface LatLngBoundsLiteral {
    north: number;
    south: number;
    east: number;
    west: number;
  }
  interface PolygonOptions {
    map?: Map;
    /** The outline, then any holes in it, wound the other way round. */
    paths?: LatLngLiteral[][];
    clickable?: boolean;
    strokeColor?: string;
    strokeOpacity?: number;
    strokeWeight?: number;
    fillColor?: string;
    fillOpacity?: number;
  }
  class Polygon {
    constructor(opts?: PolygonOptions);
  }
  class LatLngBounds {
    constructor();
    extend(point: LatLngLiteral | LatLng): void;
  }
  class Map {
    constructor(el: HTMLElement, opts?: MapOptions);
    panTo(pos: LatLngLiteral | LatLng): void;
    panBy(x: number, y: number): void;
    setZoom(zoom: number): void;
    fitBounds(bounds: LatLngBounds, padding?: number | Padding): void;
    addListener(event: string, handler: (e: MapMouseEvent) => void): MapsEventListener;
  }
  interface GeocoderRequest {
    location?: LatLngLiteral | LatLng;
  }
  interface GeocoderAddressComponent {
    long_name: string;
    short_name: string;
    types: string[];
  }
  interface GeocoderResult {
    formatted_address: string;
    address_components: GeocoderAddressComponent[];
    types: string[];
  }
  interface GeocoderResponse {
    results: GeocoderResult[];
  }
  class Geocoder {
    geocode(request: GeocoderRequest): Promise<GeocoderResponse>;
  }
  namespace places {
    interface PlaceGeometry {
      location?: LatLng;
    }
    interface PlaceResult {
      geometry?: PlaceGeometry;
      formatted_address?: string;
      name?: string;
      address_components?: GeocoderAddressComponent[];
    }
    interface AutocompleteOptions {
      fields?: string[];
      componentRestrictions?: { country: string | string[] };
      types?: string[];
    }
    class Autocomplete {
      constructor(input: HTMLInputElement, opts?: AutocompleteOptions);
      getPlace(): PlaceResult;
      addListener(event: string, handler: () => void): MapsEventListener;
    }
  }
}
