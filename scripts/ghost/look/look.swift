// The picture tool behind a user's own look. Everything it needs ships with macOS 14.
//   look draft <Look folder> <passes folder> <initial> <photo> [photo]   a whole first look
//   look palette <photo>                              its main colors with weights
//   look cutout <photo> <out.png>                     the subject without its background
//   look crop <photo> <out> <w> <h> [x y zoom dim blur]   x/y 0...1 = center of the crop
//   look paint <pass.png> <photo> <out.png> [mark accent] [x y zoom]   photo as material
//   look icon <art.png> <ground photo or #hex> <out.png>  1024 px app icon
//   look render <page.html> <out.png> <w> <h> [wait seconds]   HTML to PNG, transparent ground
import AppKit
import CoreImage
import Vision
import WebKit

struct Problem: Error, CustomStringConvertible {
  let description: String
  init(_ text: String) { description = text }
}

let context = CIContext(options: [.workingColorSpace: CGColorSpace(name: CGColorSpace.sRGB)!])
let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

// MARK: colors (OKLCH, so equal steps look equal)

struct RGB { var r, g, b: Double }
struct LCH { var l, c, h: Double }

func linear(_ v: Double) -> Double { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
func gamma(_ v: Double) -> Double { v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1 / 2.4) - 0.055 }

func lch(_ c: RGB) -> LCH {
  let (r, g, b) = (linear(c.r), linear(c.g), linear(c.b))
  let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  let a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  let bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  let hue = atan2(bb, a)
  return LCH(l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: hypot(a, bb), h: hue)
}

func rgb(_ c: LCH) -> RGB {
  let (a, b) = (c.c * cos(c.h), c.c * sin(c.h))
  let l = pow(c.l + 0.3963377774 * a + 0.2158037573 * b, 3)
  let m = pow(c.l - 0.1055613458 * a - 0.0638541728 * b, 3)
  let s = pow(c.l - 0.0894841775 * a - 1.291485548 * b, 3)
  func fit(_ v: Double) -> Double { gamma(min(1, max(0, v))) }
  return RGB(
    r: fit(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: fit(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: fit(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s))
}

func hex(_ c: RGB) -> String {
  String(format: "#%02x%02x%02x", Int(c.r * 255 + 0.5), Int(c.g * 255 + 0.5), Int(c.b * 255 + 0.5))
}

func color(_ text: String) throws -> RGB {
  let digits = text.hasPrefix("#") ? String(text.dropFirst()) : text
  guard digits.count == 6, let v = Int(digits, radix: 16) else { throw Problem("\(text) is no #rrggbb color") }
  return RGB(r: Double(v >> 16) / 255, g: Double(v >> 8 & 255) / 255, b: Double(v & 255) / 255)
}

func contrast(_ a: RGB, _ b: RGB) -> Double {
  func light(_ c: RGB) -> Double { 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b) }
  let (x, y) = (light(a), light(b))
  return (max(x, y) + 0.05) / (min(x, y) + 0.05)
}

// MARK: pictures

func load(_ path: String) throws -> CIImage {
  guard let image = CIImage(contentsOf: URL(fileURLWithPath: path), options: [.applyOrientationProperty: true])
  else { throw Problem("cannot read \(path)") }
  return image.transformed(by: .init(translationX: -image.extent.minX, y: -image.extent.minY))
}

func save(_ image: CIImage, _ path: String) throws {
  let url = URL(fileURLWithPath: path)
  switch url.pathExtension.lowercased() {
  case "png":
    try context.writePNGRepresentation(of: image, to: url, format: .RGBA8, colorSpace: sRGB)
  case "jpg", "jpeg":
    let quality = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)
    try context.writeJPEGRepresentation(of: image, to: url, colorSpace: sRGB, options: [quality: 0.86])
  default: throw Problem("write .png or .jpg, not \(path)")
  }
}

struct Pixels {
  var data: [UInt8]
  let width, height: Int
  init(_ image: CIImage, width: Int, height: Int) {
    self.width = width
    self.height = height
    data = [UInt8](repeating: 0, count: width * height * 4)
    context.render(
      image, toBitmap: &data, rowBytes: width * 4, bounds: CGRect(x: 0, y: 0, width: width, height: height),
      format: .RGBA8, colorSpace: sRGB)
  }
  init(width: Int, height: Int) {
    self.width = width
    self.height = height
    data = [UInt8](repeating: 0, count: width * height * 4)
  }
  var image: CIImage {
    CIImage(
      bitmapData: Data(data), bytesPerRow: width * 4, size: CGSize(width: width, height: height),
      format: .RGBA8, colorSpace: sRGB)
  }
}

/// Fills w × h with the photo. x, y (0...1, from the top left) is the point kept in the middle.
func cover(_ photo: CIImage, _ w: Double, _ h: Double, x: Double = 0.5, y: Double = 0.5, zoom: Double = 1) -> CIImage {
  let size = photo.extent.size
  let scale = max(w / size.width, h / size.height) * max(1, zoom)
  let (sw, sh) = (size.width * scale, size.height * scale)
  let left = min(max(sw * x - w / 2, 0), sw - w)
  let bottom = min(max(sh * (1 - y) - h / 2, 0), sh - h)
  let filter = CIFilter(name: "CILanczosScaleTransform")!
  filter.setValue(photo.clampedToExtent(), forKey: kCIInputImageKey)
  filter.setValue(scale, forKey: kCIInputScaleKey)
  return filter.outputImage!
    .transformed(by: .init(translationX: -left, y: -bottom))
    .cropped(to: CGRect(x: 0, y: 0, width: w, height: h))
}

func dimmed(_ image: CIImage, _ light: Double, blur: Double = 0, saturation: Double = 1) -> CIImage {
  let extent = image.extent
  let soft = blur > 0 ? image.clampedToExtent().applyingGaussianBlur(sigma: blur).cropped(to: extent) : image
  return soft.applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: saturation])
    .applyingFilter(
      "CIColorMatrix",
      parameters: [
        "inputRVector": CIVector(x: light, y: 0, z: 0), "inputGVector": CIVector(x: 0, y: light, z: 0),
        "inputBVector": CIVector(x: 0, y: 0, z: light),
      ]
    ).cropped(to: extent)
}

struct Swatch { let color: LCH; let weight: Double }

/// k-means over a small copy in OKLab; the starting points are spread by lightness.
func palette(_ photo: CIImage, _ count: Int = 7) -> [Swatch] {
  let small = Pixels(cover(photo, 80, 80), width: 80, height: 80)
  let points = stride(from: 0, to: small.data.count, by: 4).map { i -> (Double, Double, Double) in
    let c = lch(RGB(r: Double(small.data[i]) / 255, g: Double(small.data[i + 1]) / 255, b: Double(small.data[i + 2]) / 255))
    return (c.l, c.c * cos(c.h), c.c * sin(c.h))
  }
  let sorted = points.sorted { $0.0 < $1.0 }
  var centers = (0..<count).map { sorted[(2 * $0 + 1) * sorted.count / (2 * count)] }
  var sizes = [Int](repeating: 0, count: count)
  for _ in 0..<14 {
    var sums = [(Double, Double, Double)](repeating: (0, 0, 0), count: count)
    sizes = [Int](repeating: 0, count: count)
    for p in points {
      var best = 0
      var near = Double.infinity
      for (i, c) in centers.enumerated() {
        // Color counts more than light, so a small bright accent gets a cluster of its own.
        let d = pow(p.0 - c.0, 2) * 0.5 + (pow(p.1 - c.1, 2) + pow(p.2 - c.2, 2)) * 4
        if d < near { (near, best) = (d, i) }
      }
      sums[best] = (sums[best].0 + p.0, sums[best].1 + p.1, sums[best].2 + p.2)
      sizes[best] += 1
    }
    for i in 0..<count where sizes[i] > 0 {
      let n = Double(sizes[i])
      centers[i] = (sums[i].0 / n, sums[i].1 / n, sums[i].2 / n)
    }
  }
  return zip(centers, sizes).filter { $0.1 > 0 }.map { c, n in
    Swatch(color: LCH(l: c.0, c: hypot(c.1, c.2), h: atan2(c.2, c.1)), weight: Double(n) / Double(points.count))
  }.sorted { $0.weight > $1.weight }
}

/// The picture's subject on nothing, trimmed. Nil when Vision finds none or it fills the picture.
func cutout(_ path: String) throws -> CIImage? {
  let photo = try load(path)
  let scale = min(1, 2400 / max(photo.extent.width, photo.extent.height))
  let small = photo.transformed(by: .init(scaleX: scale, y: scale))
  let handler = VNImageRequestHandler(ciImage: small)
  let request = VNGenerateForegroundInstanceMaskRequest()
  try handler.perform([request])
  guard let found = request.results?.first, !found.allInstances.isEmpty else { return nil }
  // The largest subject only: a face in the crowd behind it is not the figure.
  let sizes = try found.allInstances.map { one -> (Int, Double) in
    let mask = CIImage(cvPixelBuffer: try found.generateScaledMaskForImage(forInstances: [one], from: handler))
    let grid = Pixels(mask.transformed(by: .init(scaleX: 64 / mask.extent.width, y: 64 / mask.extent.height)), width: 64, height: 64)
    return (one, stride(from: 0, to: grid.data.count, by: 4).reduce(0) { $0 + Double(grid.data[$1]) } / 255 / 4096)
  }
  guard let largest = sizes.max(by: { $0.1 < $1.1 }), largest.1 > 0.015, largest.1 < 0.9 else { return nil }
  let picked = IndexSet(sizes.filter { $0.1 > largest.1 * 0.55 }.map(\.0))
  let buffer = try found.generateMaskedImage(ofInstances: picked, from: handler, croppedToInstancesExtent: true)
  let image = CIImage(cvPixelBuffer: buffer)
  return image.transformed(by: .init(translationX: -image.extent.minX, y: -image.extent.minY))
}

/// A pass holds three materials in its channels: red the body, green the marking, blue the accent.
/// Each cell of a strip gets the photo afresh, so every motif shows the same piece of it.
func paint(_ pass: CIImage, _ photo: CIImage, mark: RGB, accent: RGB, x: Double = 0.5, y: Double = 0.5, zoom: Double = 1) -> CIImage {
  let (w, h) = (Int(pass.extent.width), Int(pass.extent.height))
  let form = Pixels(pass, width: w, height: h)
  let cloth = Pixels(cover(photo, Double(h), Double(h), x: x, y: y, zoom: zoom), width: h, height: h)
  let levels = (0..<(h * h)).map { i in
    0.2126 * Double(cloth.data[i * 4]) + 0.7152 * Double(cloth.data[i * 4 + 1]) + 0.0722 * Double(cloth.data[i * 4 + 2])
  }.sorted()
  // A dark photo would sink into the sidebar: its bright parts are lifted to near white.
  let lift = min(3.2, 215 / max(levels[levels.count * 9 / 10], 1))
  let (m, a) = ([mark.r, mark.g, mark.b].map { linear($0) }, [accent.r, accent.g, accent.b].map { linear($0) })
  var out = Pixels(width: w, height: h)
  for y in 0..<h {
    for x in 0..<w {
      let i = (y * w + x) * 4
      let alpha = Double(form.data[i + 3]) / 255
      if alpha == 0 { continue }
      let part = (0..<3).map { linear(min(1, Double(form.data[i + $0]) / 255 / alpha)) }
      let t = (y * h + x % h) * 4
      for c in 0..<3 {
        let stuff = linear(min(1, Double(cloth.data[t + c]) / 255 * lift))
        let light = part[0] * (0.035 + stuff) + part[1] * m[c] + part[2] * a[c]
        out.data[i + c] = UInt8(min(255, max(0, gamma(min(1, light * 1.25)) * alpha * 255 + 0.5)))
      }
      out.data[i + 3] = form.data[i + 3]
    }
  }
  return out.image
}

func fitted(_ image: CIImage, _ w: Double, _ h: Double) -> CIImage {
  let scale = min(w / image.extent.width, h / image.extent.height)
  let small = image.applyingFilter("CILanczosScaleTransform", parameters: [kCIInputScaleKey: scale])
  return small.transformed(
    by: .init(
      translationX: (w - small.extent.width) / 2 - small.extent.minX,
      y: (h - small.extent.height) / 2 - small.extent.minY))
}

/// The photo inside the app's first letter: the mark of a picture without a clear subject.
func letter(_ initial: String, _ photo: CIImage, _ size: Double) -> CIImage {
  let ground = CGContext(
    data: nil, width: Int(size), height: Int(size), bitsPerComponent: 8, bytesPerRow: 0, space: sRGB,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  let text = NSAttributedString(
    string: String(initial.prefix(1)).uppercased(),
    attributes: [.font: NSFont.systemFont(ofSize: size, weight: .black), .foregroundColor: NSColor.white])
  let line = CTLineCreateWithAttributedString(text)
  let box = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
  let scale = size * 0.94 / max(box.width, box.height, 1)
  ground.translateBy(x: (size - box.width * scale) / 2 - box.minX * scale, y: (size - box.height * scale) / 2 - box.minY * scale)
  ground.scaleBy(x: scale, y: scale)
  CTLineDraw(line, ground)
  let mask = CIImage(cgImage: ground.makeImage()!)
  return dimmed(cover(photo, size, size), 1.15).applyingFilter("CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: mask])
}

/// Apple's icon grid: an 824 px tile with continuous corners on 1024 px.
func icon(_ art: CIImage, _ ground: CIImage) -> CIImage {
  let tile = CGRect(x: 100, y: 100, width: 824, height: 824)
  let shape = CIFilter(
    name: "CIRoundedRectangleGenerator",
    parameters: ["inputExtent": CIVector(cgRect: tile), "inputRadius": 186, "inputColor": CIColor.white])!.outputImage!
  let back = cover(ground, 824, 824).transformed(by: .init(translationX: 100, y: 100))
  let motif = fitted(art, 620, 620).transformed(by: .init(translationX: 202, y: 202))
  return motif.composited(over: back)
    .applyingFilter("CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: shape])
    .cropped(to: CGRect(x: 0, y: 0, width: 1024, height: 1024))
}

func flat(_ c: RGB) -> CIImage {
  CIImage(color: CIColor(red: c.r, green: c.g, blue: c.b)).cropped(to: CGRect(x: 0, y: 0, width: 16, height: 16))
}

// MARK: a whole first look

func draft(_ folder: String, _ passes: String, _ initial: String, _ paths: [String]) throws {
  let photos = try paths.map(load)
  let (subject, place) = (photos[0], photos.last!)
  let out = { (name: String) in "\(folder)/\(name)" }
  let swatches = palette(place) + (photos.count > 1 ? palette(subject) : [])

  let base = swatches.filter { $0.color.l < 0.55 }.max { $0.weight < $1.weight }?.color ?? swatches[0].color
  let ground = rgb(LCH(l: 0.155, c: min(base.c, 0.022), h: base.h))
  let raised = rgb(LCH(l: 0.215, c: min(base.c, 0.028), h: base.h))
  let side = rgb(LCH(l: 0.13, c: min(base.c, 0.02), h: base.h))
  // The color a person would name first: strong, and not just a few pixels.
  let loud = swatches.max { $0.color.c * pow($0.weight, 0.3) < $1.color.c * pow($1.weight, 0.3) }!.color
  var accent = LCH(l: max(loud.l, 0.74), c: min(loud.c, 0.15), h: loud.h)
  while contrast(rgb(accent), ground) < 7, accent.l < 0.93 { accent.l += 0.02 }
  let text = rgb(LCH(l: 0.955, c: min(loud.c, 0.012), h: loud.h))
  let quiet = rgb(LCH(l: 0.75, c: min(loud.c, 0.02), h: loud.h))
  let deep = rgb(LCH(l: 0.17, c: min(loud.c, 0.05), h: loud.h))
  let engraved = rgb(LCH(l: 0.34, c: min(loud.c, 0.06), h: loud.h))

  // Words stand on the left and at the top, so the photo keeps its light to the lower right.
  let stage = cover(place, 2880, 1800)
  let shade = CIFilter(
    name: "CILinearGradient",
    parameters: [
      "inputPoint0": CIVector(x: 0, y: 1300), "inputPoint1": CIVector(x: 2500, y: 500),
      "inputColor0": CIColor(red: ground.r, green: ground.g, blue: ground.b, alpha: 0.9),
      "inputColor1": CIColor(red: ground.r, green: ground.g, blue: ground.b, alpha: 0.12),
    ])!.outputImage!
  try save(shade.composited(over: dimmed(stage, 0.8)).cropped(to: stage.extent), out("stage.jpg"))
  try save(dimmed(cover(place, 1920, 1200), 0.17, blur: 6, saturation: 0.8), out("chat.jpg"))
  try save(dimmed(cover(place, 720, 2000, x: 0.3), 0.24, blur: 1.5, saturation: 0.85), out("sidebar.jpg"))
  try save(cover(subject, 840, 1050), out("report.jpg"))

  let figure = try cutout(paths[0])
  let mark = figure ?? letter(initial, subject, 1024)
  try save(fitted(mark, 1200, 1200).cropped(to: CGRect(x: 0, y: 0, width: 1200, height: 1200)), out("figure.png"))
  try save(fitted(mark, 256, 256).cropped(to: CGRect(x: 0, y: 0, width: 256, height: 256)), out("mark.png"))
  try save(icon(mark, figure == nil ? flat(ground) : dimmed(place, 0.7)), out("icon.png"))
  for name in ["glyphs", "projects"] {
    try save(paint(load("\(passes)/\(name).png"), subject, mark: engraved, accent: rgb(accent)), out("\(name).png"))
  }

  let look: [String: Any] = [
    "name": "",
    "colors": [
      "background": hex(ground), "surface": hex(raised), "sidebar": hex(side), "text": hex(text),
      "quietText": hex(quiet), "accent": hex(rgb(accent)), "accentText": hex(deep), "message": hex(rgb(LCH(l: 0.27, c: min(loud.c, 0.05), h: loud.h))),
    ],
    "stagePosition": "60% 50%",
    "reportRatio": "4 / 5",
  ]
  let json = try JSONSerialization.data(withJSONObject: look, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
  try json.write(to: URL(fileURLWithPath: out("look.json")), options: .atomic)
}

// MARK: HTML to PNG

final class Page: NSObject, WKNavigationDelegate {
  var done: Result<Void, Error>?
  func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) { done = .success(()) }
  func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { done = .failure(error) }
  func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { done = .failure(error) }
}

func wait(_ seconds: Double, until ready: () -> Bool) {
  let end = Date().addingTimeInterval(seconds)
  while !ready(), Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
}

func render(_ page: String, _ out: String, _ w: Double, _ h: Double, _ pause: Double, script: String? = nil) throws {
  // No Dock icon and no focus: the window is never shown.
  NSApplication.shared.setActivationPolicy(.prohibited)
  let frame = CGRect(x: 0, y: 0, width: w, height: h)
  let window = NSWindow(contentRect: frame, styleMask: .borderless, backing: .buffered, defer: false)
  let view = WKWebView(frame: frame)
  view.setValue(false, forKey: "drawsBackground")
  window.contentView = view
  let watcher = Page()
  view.navigationDelegate = watcher
  let url = URL(fileURLWithPath: page)
  view.loadFileURL(url, allowingReadAccessTo: URL(fileURLWithPath: "/"))
  wait(30) { watcher.done != nil }
  guard let done = watcher.done else { throw Problem("the page did not load within 30 s") }
  try done.get()
  if let script {
    var ran: Result<Void, Error>?
    view.evaluateJavaScript(script + "; null") { _, error in ran = error.map { .failure($0) } ?? .success(()) }
    wait(10) { ran != nil }
    try ran?.get()
  }
  wait(pause) { false }
  let options = WKSnapshotConfiguration()
  options.rect = frame
  options.snapshotWidth = NSNumber(value: w)
  var shot: Result<NSImage, Error>?
  view.takeSnapshot(with: options) { image, error in
    shot = image.map { .success($0) } ?? .failure(error ?? Problem("no picture"))
  }
  wait(30) { shot != nil }
  guard let picture = try shot?.get().cgImage(forProposedRect: nil, context: nil, hints: nil) else { throw Problem("no picture") }
  try save(CIImage(cgImage: picture), out)
}

// MARK: the app in a look

/// The same reading of look.json as the app's server (look.ts), with what it would leave out.
func tokens(_ folder: String) throws -> (all: [String: String], problems: [String]) {
  let data = try Data(contentsOf: URL(fileURLWithPath: "\(folder)/look.json"))
  guard let look = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw Problem("look.json is no object") }
  let colors = look["colors"] as? [String: Any] ?? [:]
  var (all, problems, valid) = ([String: String](), [String](), [String: RGB]())
  for key in ["background", "surface", "sidebar", "text", "quietText", "accent", "accentText", "message"] {
    if let value = colors[key] as? String, value.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil {
      all["--own-\(key)"] = value
      valid[key] = try color(value)
    } else {
      problems.append("colors.\(key) must be a color like #1a2b3c")
    }
  }
  for (text, ground, least) in [
    ("text", "background", 7.0), ("text", "surface", 7), ("text", "message", 7), ("text", "sidebar", 7),
    ("quietText", "background", 4.5), ("quietText", "sidebar", 4.5), ("accent", "background", 4.5), ("accentText", "accent", 4.5),
  ] {
    guard let a = valid[text], let b = valid[ground] else { continue }
    let reached = contrast(a, b)
    if reached < least {
      problems.append(String(format: "colors.%@ on colors.%@ has a contrast of %.1f, it needs %.1f", text, ground, reached, least))
    }
  }
  for (key, name, form) in [
    ("stagePosition", "--look-stage-at", "^\\d{1,3}% \\d{1,3}%$"), ("stagePositionSmall", "--look-stage-at-small", "^\\d{1,3}% \\d{1,3}%$"),
    ("reportRatio", "--look-report-ratio", "^\\d{1,4} / \\d{1,4}$"), ("reportWidth", "--look-report-width", "^\\d{1,2}(\\.\\d{1,2})?rem$"),
  ] {
    guard let value = look[key] else { continue }
    if let value = value as? String, value.range(of: form, options: .regularExpression) != nil { all[name] = value } else { problems.append("\(key) has the wrong form") }
  }
  return (all, problems)
}

func preview(_ folder: String, _ out: String) throws {
  let tool = URL(fileURLWithPath: Bundle.main.executablePath ?? CommandLine.arguments[0]).resolvingSymlinksInPath().deletingLastPathComponent()
  var (all, problems) = try tokens(folder)
  for file in try FileManager.default.contentsOfDirectory(atPath: folder) {
    let url = URL(fileURLWithPath: folder).appendingPathComponent(file)
    guard ["png", "jpg", "jpeg", "webp"].contains(url.pathExtension.lowercased()) else { continue }
    all["--look-\(url.deletingPathExtension().lastPathComponent)"] = "url(\"\(url.absoluteString)\")"
  }
  let css = (try? String(contentsOfFile: "\(folder)/look.css", encoding: .utf8)) ?? ""
  if css.range(of: "@import|@charset|url\\(|</style", options: [.regularExpression, .caseInsensitive]) != nil {
    problems.append("look.css: no @import and no url(), pictures come as var(--look-extra-NAME)")
  }
  let json = { (value: Any) in String(decoding: try JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed), as: UTF8.self) }
  try FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
  for (name, page, w, h) in [("home", "home", 1440.0, 900.0), ("home-small", "home", 900, 720), ("chat", "chat", 1440, 900)] {
    try render(
      tool.appendingPathComponent("preview.html").path, "\(out)/\(name).png", w, h, 0.8,
      script: "wear(\(json(page)), \(json(all)), \(json(css)))")
  }
  print(problems.isEmpty ? "look.json is fine" : problems.joined(separator: "\n"))
}

// MARK: commands

func number(_ list: [String], _ i: Int, _ standard: Double) throws -> Double {
  guard i < list.count else { return standard }
  guard let v = Double(list[i]), v.isFinite else { throw Problem("\(list[i]) is not a number") }
  return v
}

func run(_ all: [String]) throws {
  let args = Array(all.dropFirst())
  func need(_ n: Int) throws { if args.count < n { throw Problem("too few arguments") } }
  switch all.first {
  case "draft":
    try need(4)
    try draft(args[0], args[1], args[2], Array(args[3...].prefix(2)))
  case "palette":
    try need(1)
    for s in palette(try load(args[0])) {
      print(hex(rgb(s.color)), String(format: "%3.0f %%  light %.2f  strong %.3f", s.weight * 100, s.color.l, s.color.c))
    }
  case "cutout":
    try need(2)
    guard let image = try cutout(args[0]) else { throw Problem("no clear subject in this picture") }
    try save(image, args[1])
  case "crop":
    try need(4)
    let image = cover(
      try load(args[0]), try number(args, 2, 0), try number(args, 3, 0), x: try number(args, 4, 0.5),
      y: try number(args, 5, 0.5), zoom: try number(args, 6, 1))
    try save(dimmed(image, try number(args, 7, 1), blur: try number(args, 8, 0)), args[1])
  case "paint":
    try need(3)
    try save(
      paint(
        try load(args[0]), try load(args[1]), mark: try color(args.count > 3 ? args[3] : "#141210"),
        accent: try color(args.count > 4 ? args[4] : "#e8e2d6"), x: try number(args, 5, 0.5),
        y: try number(args, 6, 0.5), zoom: try number(args, 7, 1)), args[2])
  case "icon":
    try need(3)
    try save(icon(try load(args[0]), args[1].hasPrefix("#") ? flat(try color(args[1])) : try load(args[1])), args[2])
  case "render":
    try need(4)
    try render(args[0], args[1], try number(args, 2, 0), try number(args, 3, 0), try number(args, 4, 0.6))
  case "preview":
    try need(2)
    try preview(args[0], args[1])
  default: throw Problem("commands: draft, palette, cutout, crop, paint, icon, render, preview (see the skill)")
  }
}

do { try run(Array(CommandLine.arguments.dropFirst())) } catch {
  FileHandle.standardError.write(Data("look: \(error)\n".utf8))
  exit(1)
}
