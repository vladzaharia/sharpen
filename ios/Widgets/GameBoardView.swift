import SwiftUI

enum BoardStyle {
    #if STRIDE
        static let accent = Color(red: 20 / 255, green: 214 / 255, blue: 1)
        static let open = "Open Stride"
    #else
        static let accent = Color(red: 1, green: 59 / 255, blue: 81 / 255)
        static let open = "Open Rally"
    #endif
}
