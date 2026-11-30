package gt.com.aguapura.application.dto.validation;

import gt.com.aguapura.application.dto.sales.CreateSaleRequest;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import gt.com.aguapura.application.dto.location.GeoLocationRequest;

import static org.assertj.core.api.Assertions.assertThat;

class WholeNumberValidatorTest {
    private final Validator validator = Validation.buildDefaultValidatorFactory().getValidator();

    private CreateSaleRequest saleWithQuantity(String qty) {
        return new CreateSaleRequest(
                UUID.randomUUID(),
                UUID.randomUUID(),
                UUID.randomUUID(),
                List.of(new CreateSaleRequest.ItemRequest(UUID.randomUUID(), new BigDecimal(qty))),
                List.of(new CreateSaleRequest.PaymentRequest("CASH", new BigDecimal("10.00"), null, null, null)),
                new GeoLocationRequest(new BigDecimal("14.6349"), new BigDecimal("-90.5069"), BigDecimal.ONE, Instant.now())
        );
    }

    @Test
    void acceptsWholeNumbersIncludingTrailingZeros() {
        assertThat(validator.validate(saleWithQuantity("1"))).isEmpty();
        assertThat(validator.validate(saleWithQuantity("15"))).isEmpty();
        assertThat(validator.validate(saleWithQuantity("1.0000"))).isEmpty();
    }

    @Test
    void rejectsFractionalQuantities() {
        assertThat(validator.validate(saleWithQuantity("14.9999"))).isNotEmpty();
        assertThat(validator.validate(saleWithQuantity("1.5"))).isNotEmpty();
        assertThat(validator.validate(saleWithQuantity("0.0001"))).isNotEmpty();
    }
}
