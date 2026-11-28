import Foundation
import CoreLocation
import MapKit

/// Places and travel time for Jot-It!, all on the iPhone with Apple Maps (no accounts, no keys):
/// - search: find a place by name or address
/// - here: where you are right now (to save "I'm here now")
/// - eta: how long it takes to get somewhere now, from here or from another saved place, with traffic
final class JotItPlaces: NSObject, CLLocationManagerDelegate {
    static let shared = JotItPlaces()
    private let manager = CLLocationManager()
    private var waiting: [(CLLocation?) -> Void] = []
    private var last: CLLocation?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    /// One fresh-enough location (asks permission the first time).
    func location(_ done: @escaping (CLLocation?) -> Void) {
        if let l = last, -l.timestamp.timeIntervalSinceNow < 120 { done(l); return }
        switch manager.authorizationStatus {
        case .denied, .restricted: done(nil); return
        case .notDetermined: manager.requestWhenInUseAuthorization()
        default: break
        }
        waiting.append(done)
        if waiting.count == 1 { manager.requestLocation() }
    }

    private func finish(_ l: CLLocation?) {
        if let l { last = l }
        let w = waiting; waiting = []
        DispatchQueue.main.async { w.forEach { $0(l) } }
    }

    func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) { finish(locations.last) }
    func locationManager(_ m: CLLocationManager, didFailWithError error: Error) { finish(nil) }
    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        if !waiting.isEmpty, m.authorizationStatus == .authorizedWhenInUse || m.authorizationStatus == .authorizedAlways { m.requestLocation() }
        else if m.authorizationStatus == .denied { finish(nil) }
    }

    // MARK: ops

    func search(_ query: String, done: @escaping ([[String: Any]]) -> Void) {
        location { here in
            let req = MKLocalSearch.Request()
            req.naturalLanguageQuery = query
            if let here { req.region = MKCoordinateRegion(center: here.coordinate, latitudinalMeters: 60_000, longitudinalMeters: 60_000) }
            MKLocalSearch(request: req).start { resp, _ in
                let items = (resp?.mapItems ?? []).prefix(8).map { m -> [String: Any] in
                    let p = m.placemark
                    let addr = [p.subThoroughfare, p.thoroughfare, p.locality].compactMap { $0 }.joined(separator: " ")
                    return ["name": m.name ?? addr, "addr": addr, "lat": p.coordinate.latitude, "lng": p.coordinate.longitude]
                }
                DispatchQueue.main.async { done(Array(items)) }
            }
        }
    }

    func here(_ done: @escaping ([String: Any]?) -> Void) {
        location { l in
            guard let l else { done(nil); return }
            CLGeocoder().reverseGeocodeLocation(l) { marks, _ in
                let p = marks?.first
                let addr = [p?.subThoroughfare, p?.thoroughfare, p?.locality].compactMap { $0 }.joined(separator: " ")
                DispatchQueue.main.async { done(["name": p?.name ?? "Here", "addr": addr, "lat": l.coordinate.latitude, "lng": l.coordinate.longitude]) }
            }
        }
    }

    /// Minutes to get to (lat,lng) now. From a given point, or from where you are.
    func eta(to: CLLocationCoordinate2D, from: CLLocationCoordinate2D?, mode: String, done: @escaping (Double?) -> Void) {
        let run: (CLLocationCoordinate2D) -> Void = { start in
            let req = MKDirections.Request()
            req.source = MKMapItem(placemark: MKPlacemark(coordinate: start))
            req.destination = MKMapItem(placemark: MKPlacemark(coordinate: to))
            req.transportType = mode == "walk" ? .walking : mode == "transit" ? .transit : .automobile
            req.departureDate = Date()
            MKDirections(request: req).calculateETA { resp, _ in
                DispatchQueue.main.async { done(resp.map { $0.expectedTravelTime / 60 }) }
            }
        }
        if let from { run(from); return }
        location { l in if let l { run(l.coordinate) } else { done(nil) } }
    }
}
