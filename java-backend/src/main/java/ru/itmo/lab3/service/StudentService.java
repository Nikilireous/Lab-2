package ru.itmo.lab3.service;

import jakarta.ejb.Stateless;
import jakarta.inject.Inject;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Map;
import java.util.Set;
import ru.itmo.lab3.api.ApiException;
import ru.itmo.lab3.dto.StudentDto;
import ru.itmo.lab3.dto.StudentFilter;
import ru.itmo.lab3.model.Student;
import ru.itmo.lab3.repository.StudentRepository;
import ru.itmo.lab3.repository.StudentAudit;

@Stateless
public class StudentService {
    @Inject
    private StudentRepository repository;

    @Inject
    private StudentAudit audit;

    public Student find(String isuId) {
        Student student = repository.find(isuId);
        if (student == null) throw new ApiException(404, "detail", "Студент не найден.");
        return student;
    }

    public StudentRepository.SearchResult search(Map<String, String> values) {
        return repository.search(parseFilter(values));
    }

    public Student create(StudentDto input, String actor, boolean imported) {
        if (input == null) throw new ApiException(422, "detail", "Тело запроса обязательно.");
        if (input.isuId == null || !input.isuId.matches("[1-9]\\d{5}"))
            throw new ApiException(422, "isuId", "ИСУ ID должен состоять из 6 цифр.");
        if (repository.find(input.isuId) != null)
            throw new ApiException(409, "isuId", "Студент с таким ИСУ ID уже существует.");

        Student student = new Student();
        student.setIsuId(input.isuId);
        apply(student, input, true);
        repository.create(student);
        audit.record(imported ? "imported" : "created", actor, null, StudentDto.from(student));
        return student;
    }

    public Student replace(String isuId, StudentDto input, String actor) {
        return change(isuId, input, true, actor);
    }

    public Student patch(String isuId, StudentDto input, String actor) {
        return change(isuId, input, false, actor);
    }

    private Student change(String isuId, StudentDto input, boolean full, String actor) {
        if (input == null) throw new ApiException(422, "detail", "Тело запроса обязательно.");
        Student student = findForChange(isuId);
        if (input.isuId != null && !input.isuId.equals(isuId))
            throw new ApiException(422, "isuId", "Нельзя изменить ИСУ ID студента.");
        StudentDto before = StudentDto.from(student);
        apply(student, input, full);
        audit.record("updated", actor, before, StudentDto.from(student));
        return student;
    }

    public void delete(String isuId, String actor) {
        Student student = findForChange(isuId);
        StudentDto before = StudentDto.from(student);
        repository.delete(student);
        audit.record("deleted", actor, before, null);
    }

    private Student findForChange(String isuId) {
        Student student = repository.findForChange(isuId);
        if (student == null) throw new ApiException(404, "detail", "Студент не найден.");
        return student;
    }

    private void apply(Student student, StudentDto input, boolean full) {
        if (full && (input.fullName == null || input.group == null || input.dormitory == null
                || input.room == null || input.settlementDate == null || input.isForeign == null))
            throw new ApiException(422, "detail", "Для полного сохранения нужны все обязательные поля.");

        if (input.fullName != null) {
            String name = input.fullName.trim().replaceAll("\\s+", " ");
            if (!name.matches("[A-Za-zА-Яа-яЁё -]{2,120}"))
                throw new ApiException(422, "fullName", "ФИО: 2–120 букв, пробелы и дефисы.");
            student.setFullName(name);
        }
        if (input.group != null) {
            if (!input.group.matches("[A-Z][1-4][1-5]\\d{2}"))
                throw new ApiException(422, "group", "Ожидается формат группы, например P3212.");
            student.setGroup(input.group);
        }
        if (input.dormitory != null) {
            if (input.dormitory < 1 || input.dormitory > 20)
                throw new ApiException(422, "dormitory", "Общежитие «" + input.dormitory
                    + "» указано неверно: введите номер от 1 до 20.");
            student.setDormitory(input.dormitory);
        }
        if (input.room != null) {
            if (input.room < 100 || input.room > 599)
                throw new ApiException(422, "room", "Комната «" + input.room
                    + "» указана неверно: введите номер от 100 до 599.");
            student.setRoom(input.room);
        }
        if (input.settlementDate != null) {
            LocalDate date = parseDate("settlementDate", input.settlementDate);
            LocalDate earliest = LocalDate.of(2010, 1, 1);
            LocalDate latest = LocalDate.now().plusMonths(1);
            if (date.isBefore(earliest) || date.isAfter(latest))
                throw new ApiException(422, "settlementDate", "Укажите дату с " + earliest + " по " + latest + ".");
            student.setSettlementDate(date);
        }
        if (input.isForeign != null) student.setForeign(input.isForeign);
        if (input.notes != null || full) {
            String notes = input.notes == null ? "" : input.notes.trim();
            if (notes.length() > 500) throw new ApiException(422, "notes", "Максимум 500 символов.");
            student.setNotes(notes);
        }
    }

    public StudentFilter parseFilter(Map<String, String> values) {
        StudentFilter filter = new StudentFilter();
        String fullName = values.get("fullName");
        if (fullName != null) fullName = fullName.trim().replaceAll("\\s+", " ");
        if (fullName != null && !fullName.matches("[A-Za-zА-Яа-яЁё -]{2,120}"))
            throw new ApiException(422, "fullName", "Введите не меньше двух букв имени, фамилии или отчества.");
        filter.fullName = fullName;
        String group = values.get("group");
        if (group != null && !group.matches("[A-Z][1-4][1-5]\\d{2}"))
            throw new ApiException(422, "group", "Ожидается формат группы, например P3212.");
        filter.group = group;
        String isuId = values.get("isuId");
        if (isuId != null && !isuId.matches("[1-9]\\d{5}"))
            throw new ApiException(422, "isuId", "Неверный ИСУ ID.");
        filter.isuId = isuId;
        filter.dormitory = number(values.get("dormitory"), "dormitory", "Общежитие указано неверно", 1, 20);
        filter.room = number(values.get("room"), "room", "Комната указана неверно", 100, 599);
        String foreign = values.get("isForeign");
        if (foreign != null) {
            if (!foreign.equals("true") && !foreign.equals("false"))
                throw new ApiException(422, "isForeign", "Используйте true или false.");
            filter.isForeign = Boolean.valueOf(foreign);
        }
        filter.settlementDate = optionalDate("settlementDate", values.get("settlementDate"));
        filter.dateFrom = optionalDate("dateFrom", values.get("dateFrom"));
        filter.dateTo = optionalDate("dateTo", values.get("dateTo"));
        if (filter.dateFrom != null && filter.dateTo != null && filter.dateFrom.isAfter(filter.dateTo))
            throw new ApiException(422, "dateTo", "Конец периода " + filter.dateTo
                + " раньше начала " + filter.dateFrom + ".");
        filter.search = values.get("search");
        if (filter.search != null && filter.search.length() > 120)
            throw new ApiException(422, "search", "Максимум 120 символов.");
        filter.notes = values.get("notes");
        if (filter.notes != null && filter.notes.length() > 500)
            throw new ApiException(422, "notes", "Максимум 500 символов.");

        String sort = values.getOrDefault("sort", "isuId");
        if (!Set.of("fullName", "group", "isuId", "dormitory", "room", "settlementDate", "isForeign").contains(sort))
            throw new ApiException(422, "sort", "Неизвестное поле сортировки.");
        filter.sort = sort;
        String order = values.getOrDefault("order", "asc");
        if (!order.equals("asc") && !order.equals("desc"))
            throw new ApiException(422, "order", "Используйте asc или desc.");
        filter.descending = order.equals("desc");

        filter.page = number(values.getOrDefault("page", "1"), "page", "Номер страницы указан неверно", 1, 100000);
        filter.size = number(values.getOrDefault("size", "20"), "size", "Размер страницы указан неверно", 1, 100);
        return filter;
    }

    private static Integer number(String raw, String field, String label, int min, int max) {
        if (raw == null) return null;
        try {
            int value = Integer.parseInt(raw);
            if (value >= min && value <= max) return value;
        } catch (NumberFormatException ignored) {
            // Возвращаем одинаковую ошибку для текста и числа вне диапазона.
        }
        String shown = raw.length() > 20 ? raw.substring(0, 20) + "…" : raw;
        throw new ApiException(422, field, label + " (получено «" + shown + "»): введите число от "
            + min + " до " + max + ".");
    }

    private static LocalDate optionalDate(String field, String raw) {
        return raw == null ? null : parseDate(field, raw);
    }

    private static LocalDate parseDate(String field, String raw) {
        try {
            return LocalDate.parse(raw);
        } catch (DateTimeParseException error) {
            throw new ApiException(422, field, "Нужна дата в формате ГГГГ-ММ-ДД.");
        }
    }
}
