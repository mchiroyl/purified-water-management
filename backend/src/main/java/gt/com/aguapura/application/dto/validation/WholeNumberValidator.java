package gt.com.aguapura.application.dto.validation;

import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;

import java.math.BigDecimal;

public class WholeNumberValidator implements ConstraintValidator<WholeNumber, BigDecimal> {
    @Override
    public boolean isValid(BigDecimal value, ConstraintValidatorContext context) {
        if (value == null) {
            return true;
        }
        if (value.compareTo(BigDecimal.ZERO) == 0) {
            return true;
        }
        return value.stripTrailingZeros().scale() <= 0;
    }
}
