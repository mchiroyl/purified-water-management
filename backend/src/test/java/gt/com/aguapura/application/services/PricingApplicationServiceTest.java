package gt.com.aguapura.application.services;

import gt.com.aguapura.application.dto.pricing.UpdateSpecialPriceRequest;
import gt.com.aguapura.application.ports.PricingPort;
import gt.com.aguapura.domain.exceptions.BusinessException;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class PricingApplicationServiceTest {

    @Test
    void updateSpecialPriceRemovesExpiryAndUpdatesAmount() {
        var port = mock(PricingPort.class);
        var service = new PricingApplicationService(port);
        var id = UUID.randomUUID();
        var customerId = UUID.randomUUID();
        var presentationId = UUID.randomUUID();
        var actorId = UUID.randomUUID();
        var validFrom = Instant.parse("2026-10-20T14:00:00Z");

        var current = new PricingPort.SpecialPriceView(
                id, customerId, "CLI-001", "Tienda Central",
                presentationId, "FARDO-22", "FARDO 22 UNIDAD",
                new BigDecimal("3.50"), validFrom, Instant.parse("2026-11-30T23:59:00Z"),
                "ACTIVE", null, null, null
        );
        var updated = new PricingPort.SpecialPriceView(
                id, customerId, "CLI-001", "Tienda Central",
                presentationId, "FARDO-22", "FARDO 22 UNIDAD",
                new BigDecimal("3.25"), validFrom, null,
                "ACTIVE", null, null, null
        );

        when(port.findSpecialPriceById(id)).thenReturn(Optional.of(current));
        when(port.customerEligibleForBenefits(customerId)).thenReturn(true);
        when(port.presentationExists(presentationId)).thenReturn(true);
        when(port.updateSpecialPrice(id, new BigDecimal("3.25"), null, "ACTIVE", actorId)).thenReturn(updated);

        var result = service.updateSpecialPrice(
                id,
                new UpdateSpecialPriceRequest(new BigDecimal("3.25"), null, "active"),
                actorId
        );

        assertThat(result.unitPrice()).isEqualByComparingTo("3.25");
        assertThat(result.validTo()).isNull();
        assertThat(result.status()).isEqualTo("ACTIVE");
        verify(port).updateSpecialPrice(id, new BigDecimal("3.25"), null, "ACTIVE", actorId);
    }

    @Test
    void updateSpecialPriceCanDeactivateWithoutCheckingEligibility() {
        var port = mock(PricingPort.class);
        var service = new PricingApplicationService(port);
        var id = UUID.randomUUID();
        var customerId = UUID.randomUUID();
        var presentationId = UUID.randomUUID();
        var actorId = UUID.randomUUID();
        var validFrom = Instant.parse("2026-10-20T14:00:00Z");

        var current = new PricingPort.SpecialPriceView(
                id, customerId, "CLI-001", "Tienda Central",
                presentationId, "FARDO-22", "FARDO 22 UNIDAD",
                new BigDecimal("3.50"), validFrom, null,
                "ACTIVE", null, null, null
        );
        var updated = new PricingPort.SpecialPriceView(
                id, customerId, "CLI-001", "Tienda Central",
                presentationId, "FARDO-22", "FARDO 22 UNIDAD",
                new BigDecimal("3.50"), validFrom, null,
                "INACTIVE", null, null, null
        );

        when(port.findSpecialPriceById(id)).thenReturn(Optional.of(current));
        when(port.updateSpecialPrice(id, new BigDecimal("3.50"), null, "INACTIVE", actorId)).thenReturn(updated);

        var result = service.updateSpecialPrice(
                id,
                new UpdateSpecialPriceRequest(new BigDecimal("3.50"), null, "INACTIVE"),
                actorId
        );

        assertThat(result.status()).isEqualTo("INACTIVE");
        verify(port, never()).customerEligibleForBenefits(any());
        verify(port).updateSpecialPrice(id, new BigDecimal("3.50"), null, "INACTIVE", actorId);
    }

    @Test
    void updateSpecialPriceRejectsValidToBeforeValidFrom() {
        var port = mock(PricingPort.class);
        var service = new PricingApplicationService(port);
        var id = UUID.randomUUID();
        var validFrom = Instant.parse("2026-11-10T10:00:00Z");

        when(port.findSpecialPriceById(id)).thenReturn(Optional.of(new PricingPort.SpecialPriceView(
                id, UUID.randomUUID(), "CLI-001", "Tienda Central",
                UUID.randomUUID(), "FARDO-22", "FARDO 22 UNIDAD",
                new BigDecimal("3.50"), validFrom, null,
                "ACTIVE", null, null, null
        )));

        assertThatThrownBy(() -> service.updateSpecialPrice(
                id,
                new UpdateSpecialPriceRequest(new BigDecimal("3.50"), Instant.parse("2026-11-09T10:00:00Z"), "ACTIVE"),
                UUID.randomUUID()
        ))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("posterior");
    }

    @Test
    void updateSpecialPriceRejectsInvalidStatus() {
        var port = mock(PricingPort.class);
        var service = new PricingApplicationService(port);

        assertThatThrownBy(() -> service.updateSpecialPrice(
                UUID.randomUUID(),
                new UpdateSpecialPriceRequest(new BigDecimal("3.50"), null, "PAUSED"),
                UUID.randomUUID()
        ))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("ACTIVE o INACTIVE");
    }
}
