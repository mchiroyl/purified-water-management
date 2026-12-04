package gt.com.aguapura.application.dto.pricing;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

import java.math.BigDecimal;
import java.time.Instant;

public record UpdateSpecialPriceRequest(
        @NotNull @DecimalMin("0.01") BigDecimal unitPrice,
        Instant validTo,
        @NotBlank String status
) {
}
