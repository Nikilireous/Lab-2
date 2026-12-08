package ru.itmo.lab3.service;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.PushbackReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVRecord;
import ru.itmo.lab3.api.ApiException;
import ru.itmo.lab3.dto.StudentDto;

@ApplicationScoped
public class StudentCsvImport {
    private static final List<String> HEADER = List.of(
        "isuId", "fullName", "group", "dormitory", "room", "settlementDate", "isForeign", "notes"
    );

    @Inject
    private StudentService students;

    public record Problem(long line, String message) {}
    public record Result(int created, int conflicts, int invalid, List<Problem> errors) {}

    public Result read(InputStream input, String actor) {
        int created = 0;
        int conflicts = 0;
        int invalid = 0;
        long line = 1;
        List<Problem> errors = new ArrayList<>();
        try (var reader = new PushbackReader(new InputStreamReader(input, StandardCharsets.UTF_8.newDecoder()))) {
            int first = reader.read();
            if (first != -1 && first != '\uFEFF') reader.unread(first);
            try (var parser = CSVFormat.DEFAULT.parse(reader)) {
                var records = parser.iterator();
                if (!records.hasNext() || !records.next().toList().equals(HEADER)) {
                    return new Result(0, 0, 1, List.of(new Problem(1, "Ожидаются столбцы: " + String.join(", ", HEADER))));
                }
                while (records.hasNext()) {
                    CSVRecord row = records.next();
                    line = row.getRecordNumber();
                    try {
                        students.create(student(row), actor, true);
                        created++;
                    } catch (ApiException error) {
                        if (error.getStatus() == 409) conflicts++;
                        else {
                            invalid++;
                            report(errors, line, String.join(" ", error.getErrors().values()));
                        }
                    }
                }
            }
        } catch (IOException | UncheckedIOException error) {
            invalid++;
            report(errors, line + 1, "CSV: некорректная запись или кодировка UTF-8.");
        }
        return new Result(created, conflicts, invalid, errors);
    }

    private static void report(List<Problem> errors, long line, String text) {
        if (errors.size() < 20) errors.add(new Problem(line, text));
    }

    private static StudentDto student(CSVRecord row) {
        if (row.size() != HEADER.size())
            throw new ApiException(422, "csv", "В записи должно быть восемь полей.");
        StudentDto dto = new StudentDto();
        dto.isuId = row.get(0);
        dto.fullName = row.get(1);
        dto.group = row.get(2);
        dto.dormitory = number(row.get(3), "Общежитие");
        dto.room = number(row.get(4), "Комната");
        dto.settlementDate = row.get(5);
        String status = row.get(6);
        if (!status.equals("true") && !status.equals("false"))
            throw new ApiException(422, "isForeign", "Статус студента: укажите true или false.");
        dto.isForeign = Boolean.parseBoolean(status);
        dto.notes = row.get(7);
        return dto;
    }

    private static int number(String value, String field) {
        try {
            if (value.matches("[0-9]+")) return Integer.parseInt(value);
        } catch (NumberFormatException ignored) {
            // Report the same field error for values that do not fit in an integer.
        }
        throw new ApiException(422, field, field + ": укажите целое число.");
    }
}
