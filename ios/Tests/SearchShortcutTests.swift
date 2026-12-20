import AppIntents
import Foundation
import XCTest

#if STRIDE
    @testable import Stride
#else
    @testable import Rally
#endif

final class SearchShortcutTests: XCTestCase {
    func testSearchExcludesPrivateGameAndRosterFieldsAndRejectsUntrustedRules() throws {
        var schedule = PhoneFixture.schedule()
        let game = schedule.plans[0]
        schedule.guild = PhoneFixture.guild
        schedule.plans[0].room = "Private changing instructions"
        schedule.plans[0].bench = ["23 Taylor · Goalie"]
        schedule.plans[0].spot = "Centre"
        let product = Product.current
        #if STRIDE
            let path = product.root + "/rules?guild=\(PhoneFixture.guild)"
        #else
            let path = product.root + "/team/rules?guild=\(PhoneFixture.guild)&team=owls"
        #endif
        let ruleID = String(repeating: "e", count: 32)
        let rule = PhoneSchedule.Rule(id: ruleID, title: "Icing", path: path + "&rule=" + ruleID)
        schedule.rules = [rule]
        try schedule.validate()
        let indexed = SearchEntry.entries(schedule, now: schedule.at)
        XCTAssertEqual(indexed.map(\.title), [game.place, rule.title])
        XCTAssertEqual(indexed.first?.destination, game.destination)
        XCTAssertTrue(indexed.allSatisfy { product.accepts($0.destination) })
        XCTAssertTrue(indexed.allSatisfy { !$0.id.contains(game.id) })
        XCTAssertNil(rule.destination(guild: "100000000000000006"))
        schedule.rules = []
        schedule.plans[0].cancelled = true
        XCTAssertTrue(SearchEntry.entries(schedule, now: schedule.at).isEmpty)
        schedule.rules = [PhoneSchedule.Rule(id: ruleID, title: rule.title, path: rule.path + "&sig=not-allowed")]
        XCTAssertThrowsError(try schedule.validate())
    }

    func testGameChoicesAreCurrentConfirmedAndAuthenticated() {
        var schedule = PhoneFixture.schedule()
        XCTAssertEqual(HockeyGame.choices(schedule, now: schedule.at).map(\.id), [PhoneFixture.game])
        XCTAssertTrue(HockeyGame.choices(schedule, now: schedule.plans[0].end).isEmpty)
        schedule.plans[0].confirmed = false
        XCTAssertTrue(HockeyGame.choices(schedule, now: schedule.at).isEmpty)
        schedule.plans[0].confirmed = true
        schedule.plans[0].cancelled = true
        XCTAssertTrue(HockeyGame.choices(schedule, now: schedule.at).isEmpty)
        #if STRIDE
            XCTAssertEqual(GameDeparture.authenticationPolicy, .requiresAuthentication)
            XCTAssertEqual(GameJersey.authenticationPolicy, .requiresAuthentication)
            XCTAssertEqual(PackBag.authenticationPolicy, .requiresAuthentication)
            XCTAssertEqual(AtRink.authenticationPolicy, .requiresAuthentication)
            XCTAssertEqual(LogSkate.authenticationPolicy, .requiresAuthentication)
            XCTAssertEqual(OfferToSub.authenticationPolicy, .requiresAuthentication)
        #else
            XCTAssertEqual(GoalieCount.authenticationPolicy, .requiresAuthentication)
        #endif
    }
}
