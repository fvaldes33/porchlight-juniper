import { useMemo } from "react";
import { encode } from "uqr";

/**
 * A QR code as plain SVG (uqr builds the module grid; one path draws it), so
 * it prints crisp at any size and needs no canvas or images. Medium error
 * correction survives a fridge magnet's worth of scuffing.
 */
export function QrCode({ value, title, className }: { value: string; title: string; className?: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(value, { ecc: "M", border: 2 });
    let d = "";
    qr.data.forEach((row, y) => {
      row.forEach((on, x) => {
        if (on) d += `M${x} ${y}h1v1h-1z`;
      });
    });
    return { size: qr.size, path: d };
  }, [value]);

  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={title} className={className} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#0b0d0e" />
    </svg>
  );
}

const escapeWifi = (s: string) => s.replace(/([\\;,:"])/g, "\\$1");

/** The standard Wi-Fi QR payload (phones offer to join the network). */
export function wifiQrValue(network: string, password: string): string {
  return password ? `WIFI:T:WPA;S:${escapeWifi(network)};P:${escapeWifi(password)};;` : `WIFI:T:nopass;S:${escapeWifi(network)};;`;
}
