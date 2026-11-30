package gt.com.aguapura.application.dto.inventory;

import gt.com.aguapura.application.dto.validation.WholeNumber;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.util.UUID;

public record InventoryAdjustmentRequest(
        @NotNull UUID locationId,
        @NotNull UUID productId,
        @NotNull @Digits(integer = 14, fraction = 4) @WholeNumber BigDecimal quantityDelta,
        @NotBlank @Size(max = 500) String reason
) {
}
