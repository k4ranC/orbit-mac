// JXA (JavaScript for Automation), run by main.js with `osascript -l JavaScript`.
// Asks macOS for each app's real icon, exactly as Finder and the Dock show it (including icons stored in
// Assets.car), and writes it out as a 256px PNG. argv[0] is a JSON file: [{ app, out }, ...].
ObjC.import('AppKit');

function run(argv) {
  var jobs = JSON.parse($.NSString.stringWithContentsOfFileEncodingError(argv[0], $.NSUTF8StringEncoding, null).js);
  var ws = $.NSWorkspace.sharedWorkspace;
  var S = 256;
  var done = 0;
  for (var i = 0; i < jobs.length; i++) {
    try {
      var img = ws.iconForFile(jobs[i].app);
      var rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
        null, S, S, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
      $.NSGraphicsContext.saveGraphicsState;
      $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
      img.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, S, S), $.NSZeroRect, 2 /* source over */, 1);
      $.NSGraphicsContext.restoreGraphicsState;
      var png = rep.representationUsingTypeProperties(4 /* PNG */, $({}));
      if (png.writeToFileAtomically(jobs[i].out, true)) done++;
    } catch (e) {}
  }
  return String(done);
}
