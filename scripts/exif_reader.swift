// Minimal macOS ImageIO EXIF/GPS reader (JSON to stdout). Works for HEIC/JPEG/TIFF even on SMB mounts where mdls is empty.
// Usage: exif_reader <file> [file...] -> {"<file>": {"lat":..,"lon":..,"alt":..,"date":"YYYY:MM:DD HH:MM:SS","offset":"+08:00","make":"..","model":"..","orientation":n}}
import Foundation
import ImageIO

var out: [String: [String: Any]] = [:]
for path in CommandLine.arguments.dropFirst() {
    var info: [String: Any] = [:]
    let url = URL(fileURLWithPath: path)
    if let src = CGImageSourceCreateWithURL(url as CFURL, nil),
       let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] {
        if let gps = props[kCGImagePropertyGPSDictionary] as? [CFString: Any] {
            if let lat = gps[kCGImagePropertyGPSLatitude] as? Double { info["lat"] = lat }
            if let lon = gps[kCGImagePropertyGPSLongitude] as? Double { info["lon"] = lon }
            if let alt = gps[kCGImagePropertyGPSAltitude] as? Double { info["alt"] = alt }
        }
        if let exif = props[kCGImagePropertyExifDictionary] as? [CFString: Any] {
            if let d = exif[kCGImagePropertyExifDateTimeOriginal] as? String { info["date"] = d }
            if let o = exif[kCGImagePropertyExifOffsetTimeOriginal] as? String { info["offset"] = o }
        }
        if let tiff = props[kCGImagePropertyTIFFDictionary] as? [CFString: Any] {
            if info["date"] == nil, let d = tiff[kCGImagePropertyTIFFDateTime] as? String { info["date"] = d }
            if let m = tiff[kCGImagePropertyTIFFMake] as? String { info["make"] = m }
            if let m = tiff[kCGImagePropertyTIFFModel] as? String { info["model"] = m }
        }
        if let o = props[kCGImagePropertyOrientation] as? Int { info["orientation"] = o }
    }
    out[path] = info
}
if let data = try? JSONSerialization.data(withJSONObject: out, options: []), let s = String(data: data, encoding: .utf8) { print(s) }
