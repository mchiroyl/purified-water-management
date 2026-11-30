package gt.com.aguapura.domain.dashboard;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;

public record DashboardDateRange(Instant startInclusive, Instant endExclusive) {
    public static DashboardDateRange today(Instant now, ZoneId timezone) {
        var localDate = now.atZone(timezone).toLocalDate();
        return new DashboardDateRange(
                localDate.atStartOfDay(timezone).toInstant(),
                localDate.plusDays(1).atStartOfDay(timezone).toInstant());
    }

    public static DashboardDateRange between(LocalDate fromInclusive, LocalDate toInclusive, ZoneId timezone) {
        LocalDate endDate = toInclusive.isBefore(fromInclusive) ? fromInclusive : toInclusive;
        return new DashboardDateRange(
                fromInclusive.atStartOfDay(timezone).toInstant(),
                endDate.plusDays(1).atStartOfDay(timezone).toInstant());
    }
}
