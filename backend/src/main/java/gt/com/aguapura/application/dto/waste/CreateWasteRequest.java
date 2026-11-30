package gt.com.aguapura.application.dto.waste;

import gt.com.aguapura.application.dto.validation.WholeNumber;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record CreateWasteRequest(
        @NotNull UUID clientReference,
        @NotNull UUID routeId,
        @NotBlank @Size(max = 500) String reason,
        @NotNull Instant occurredAtLocal,
        @NotEmpty @Size(max = 100) @Valid List<Item> items,
        @NotNull @Size(max = 100) @Valid List<Evidence> evidence) {

    public record Item(
            @NotNull UUID wasteTypeId,
            @NotNull UUID presentationId,
            @NotNull @DecimalMin("1") @Digits(integer = 14, fraction = 4) @WholeNumber BigDecimal presentationQuantity,
            @NotNull @DecimalMin("1") @Digits(integer = 14, fraction = 4) @WholeNumber BigDecimal reportedDamagedUnits,
            @NotNull @DecimalMin("0") @Digits(integer = 14, fraction = 4) @WholeNumber BigDecimal recoverableUnits) {
    }

    public record Evidence(
            @NotBlank @Size(max = 500) String storageReference,
            @NotBlank @Pattern(regexp = "image/(jpeg|png|webp)") String mediaType,
            @NotBlank @Pattern(regexp = "[a-fA-F0-9]{64}") String sha256,
            @NotNull Instant capturedAtLocal) {
    }
}
